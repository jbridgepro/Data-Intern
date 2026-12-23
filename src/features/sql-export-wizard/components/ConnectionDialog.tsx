/**
 * File path: src/features/sql-export-wizard/components/ConnectionDialog.tsx
 *
 * Create or edit a database connection. It only offers options that the Rust
 * side (sql_service.rs) uses.
 */

import { useRef, useState, type FormEvent } from "react";
import {
  CheckCircle2,
  Database,
  Eye,
  EyeOff,
  FolderOpen,
  XCircle,
} from "lucide-react";
import { open as openFile } from "@tauri-apps/plugin-dialog";
import { DatabaseConnection, ServerType } from "../types";
import {
  buildConnectionString,
  getDefaultPort,
  testConnection,
  validateConnection,
  type ConnectionErrors,
} from "../utils/databaseConnection";
import { saveConnection } from "../utils/storage";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog } from "@/components/ui/dialog";
import { Field, focusFirstInvalid } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";

interface ConnectionDialogProps {
  connection: DatabaseConnection | null;
  /** `connect` is true when the user also asked to connect. */
  onSave: (connection: DatabaseConnection, connect: boolean) => void;
  onClose: () => void;
}

const FORM_ID = "sql-connection-form";

function initialForm(connection: DatabaseConnection | null) {
  const serverType: ServerType = connection?.serverType ?? "mssql";
  const onWindows = navigator.userAgent.includes("Windows");
  const windowsAuth = connection
    ? connection.authentication === "windows"
    : onWindows;

  return {
    name: connection?.name ?? "",
    serverType,
    server: connection?.server || connection?.database || "",
    port: String(connection?.port ?? getDefaultPort(serverType) ?? ""),
    windowsAuth: serverType === "mssql" && windowsAuth,
    username: connection?.username ?? "",
    password: "",
    database: connection?.database || connection?.defaultDatabase || "",
    trustServerCertificate: connection?.trustServerCertificate ?? true,
  };
}

export function ConnectionDialog({
  connection,
  onSave,
  onClose,
}: ConnectionDialogProps) {
  const formRef = useRef<HTMLFormElement>(null);
  const [newId] = useState(() => `conn-${Date.now()}`);
  const [form, setForm] = useState(() => initialForm(connection));
  const [errors, setErrors] = useState<ConnectionErrors>({});
  const [showPassword, setShowPassword] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    success: boolean;
    message: string;
    serverVersion?: string;
  } | null>(null);

  const isSqlite = form.serverType === "sqlite";
  const isMssql =
    form.serverType === "mssql" || form.serverType === "azure-sql";
  const defaultPort = getDefaultPort(form.serverType);

  const update = (changes: Partial<typeof form>) => {
    setForm((prev) => ({ ...prev, ...changes }));
    setTestResult(null);
    setErrors((prev) => {
      const next = { ...prev };
      for (const key of Object.keys(changes)) {
        delete next[key as keyof ConnectionErrors];
      }
      return next;
    });
  };

  const changeServerType = (serverType: ServerType) => {
    const keepsPort =
      form.port !== "" && form.port !== String(defaultPort ?? "");
    // A file path is no use as a host name, nor the other way round
    const keepsServer = isSqlite === (serverType === "sqlite");
    setErrors({});
    update({
      serverType,
      port: keepsPort ? form.port : String(getDefaultPort(serverType) ?? ""),
      windowsAuth: serverType === "mssql" && form.windowsAuth,
      ...(keepsServer ? {} : { server: "", database: "" }),
    });
  };

  const buildConnection = (): DatabaseConnection => {
    const server = form.server.trim();
    const database = isSqlite ? server : form.database.trim();
    return {
      // Keeps saved values that this form does not show
      ...connection,
      id: connection?.id ?? newId,
      name: form.name.trim(),
      serverType: form.serverType,
      server,
      port:
        isSqlite || form.port.trim() === ""
          ? defaultPort
          : Number(form.port),
      authentication: form.windowsAuth ? "windows" : "sql-server",
      username: form.username.trim(),
      password: form.password,
      database,
      defaultDatabase: database,
      trustServerCertificate: form.trustServerCertificate,
    };
  };

  const isValid = (value: DatabaseConnection, needsName: boolean) => {
    const found = validateConnection(value, !connection);
    if (!needsName) delete found.name;
    setErrors(found);
    if (Object.keys(found).length === 0) return true;
    focusFirstInvalid(formRef.current);
    return false;
  };

  const handleTest = async () => {
    const value = buildConnection();
    if (!isValid(value, false)) return;
    setTesting(true);
    setTestResult(null);
    setTestResult(await testConnection(value));
    setTesting(false);
  };

  const handleSave = (connect: boolean) => {
    const value = buildConnection();
    if (!isValid(value, true)) return;
    saveConnection(value);
    onSave(value, connect);
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    handleSave(true);
  };

  const handleBrowse = async () => {
    const path = await openFile({
      multiple: false,
      filters: [
        { name: "SQLite database", extensions: ["db", "sqlite", "sqlite3"] },
        { name: "All files", extensions: ["*"] },
      ],
    });
    if (typeof path === "string") update({ server: path });
  };

  return (
    <Dialog
      title={
        <>
          <Database className="h-5 w-5 text-primary" />
          {connection ? "Edit Connection" : "New Connection"}
        </>
      }
      onClose={onClose}
      closeOnBackdrop={false}
      className="max-w-2xl"
      footer={
        <>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={handleTest}
            disabled={testing}
          >
            {testing ? "Testing..." : "Test Connection"}
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => handleSave(false)}
          >
            Save
          </Button>
          <Button type="submit" form={FORM_ID}>
            Save & Connect
          </Button>
        </>
      }
    >
      <form
        id={FORM_ID}
        ref={formRef}
        noValidate
        onSubmit={handleSubmit}
        className="space-y-5"
      >
        <Field label="Connection Name" error={errors.name}>
          {(control) => (
            <Input
              {...control}
              value={form.name}
              onChange={(e) => update({ name: e.target.value })}
              placeholder="Production Server"
            />
          )}
        </Field>

        <Field label="Server Type">
          {(control) => (
            <Select
              value={form.serverType}
              onValueChange={(value) => changeServerType(value as ServerType)}
            >
              <SelectTrigger {...control}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="mssql">Microsoft SQL Server</SelectItem>
                <SelectItem value="azure-sql">Azure SQL Database</SelectItem>
                <SelectItem value="mysql">MySQL / MariaDB</SelectItem>
                <SelectItem value="postgresql">PostgreSQL</SelectItem>
                <SelectItem value="sqlite">SQLite</SelectItem>
              </SelectContent>
            </Select>
          )}
        </Field>

        {isSqlite ? (
          <Field label="Database File" error={errors.server}>
            {(control) => (
              <div className="flex gap-2">
                <Input
                  {...control}
                  value={form.server}
                  onChange={(e) => update({ server: e.target.value })}
                  placeholder="/path/to/data.db"
                />
                <Button type="button" variant="outline" onClick={handleBrowse}>
                  <FolderOpen className="h-4 w-4 mr-2" />
                  Browse
                </Button>
              </div>
            )}
          </Field>
        ) : (
          <>
            <div className="grid grid-cols-[1fr_8rem] items-start gap-4">
              <Field label="Server" error={errors.server}>
                {(control) => (
                  <Input
                    {...control}
                    value={form.server}
                    onChange={(e) => update({ server: e.target.value })}
                    placeholder="db.example.com"
                  />
                )}
              </Field>
              <Field
                label="Port"
                error={errors.port}
                hint={`Default: ${defaultPort}`}
              >
                {(control) => (
                  <Input
                    {...control}
                    inputMode="numeric"
                    value={form.port}
                    onChange={(e) => update({ port: e.target.value })}
                    placeholder={String(defaultPort)}
                  />
                )}
              </Field>
            </div>

            <Field
              label="Database (optional)"
              hint="Leave blank to use the server's default."
            >
              {(control) => (
                <Input
                  {...control}
                  value={form.database}
                  onChange={(e) => update({ database: e.target.value })}
                />
              )}
            </Field>

            {form.serverType === "mssql" && (
              <fieldset className="space-y-2">
                <legend className="mb-2 text-sm font-medium">
                  Authentication
                </legend>
                <Label className="font-normal">
                  <input
                    type="radio"
                    name="authentication"
                    checked={!form.windowsAuth}
                    onChange={() => update({ windowsAuth: false })}
                    className="h-4 w-4"
                  />
                  Username and password
                </Label>
                <Label className="font-normal">
                  <input
                    type="radio"
                    name="authentication"
                    checked={form.windowsAuth}
                    onChange={() => update({ windowsAuth: true })}
                    className="h-4 w-4"
                  />
                  Windows sign-in (only on a Windows computer)
                </Label>
              </fieldset>
            )}

            {!form.windowsAuth && (
              <div className="grid grid-cols-2 items-start gap-4">
                <Field label="Username" error={errors.username}>
                  {(control) => (
                    <Input
                      {...control}
                      autoComplete="off"
                      value={form.username}
                      onChange={(e) => update({ username: e.target.value })}
                    />
                  )}
                </Field>
                <Field
                  label="Password"
                  error={errors.password}
                  hint={
                    connection
                      ? "Leave blank to keep the password already saved."
                      : undefined
                  }
                >
                  {(control) => (
                    <div className="relative">
                      <Input
                        {...control}
                        type={showPassword ? "text" : "password"}
                        autoComplete="off"
                        value={form.password}
                        onChange={(e) => update({ password: e.target.value })}
                        className="pr-10"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword(!showPassword)}
                        aria-label="Show password"
                        aria-pressed={showPassword}
                        className="absolute right-1 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                      >
                        {showPassword ? (
                          <EyeOff className="h-4 w-4" />
                        ) : (
                          <Eye className="h-4 w-4" />
                        )}
                      </button>
                    </div>
                  )}
                </Field>
              </div>
            )}

            {isMssql && (
              <Label className="font-normal">
                <Checkbox
                  checked={form.trustServerCertificate}
                  onCheckedChange={(checked) =>
                    update({ trustServerCertificate: checked === true })
                  }
                />
                Trust server certificate
              </Label>
            )}
          </>
        )}

        <div className="space-y-1.5">
          <p className="text-xs text-muted-foreground">Connection preview</p>
          <p className="rounded bg-muted p-2 font-mono text-xs break-all">
            {buildConnectionString(buildConnection())}
          </p>
        </div>

        <div role="status">
          {testResult && (
            <div
              className={cn(
                "flex items-start gap-2 rounded-lg p-3 text-sm",
                testResult.success
                  ? "bg-green-50 text-green-800 dark:bg-green-900/20 dark:text-green-300"
                  : "bg-red-50 text-red-800 dark:bg-red-900/20 dark:text-red-300",
              )}
            >
              {testResult.success ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              ) : (
                <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
              )}
              <div className="min-w-0 break-words">
                <p className="font-medium">{testResult.message}</p>
                {testResult.success && testResult.serverVersion && (
                  <p className="text-xs">
                    Server version: {testResult.serverVersion}
                  </p>
                )}
              </div>
            </div>
          )}
        </div>
      </form>
    </Dialog>
  );
}
