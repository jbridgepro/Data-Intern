/**
 * Interactive tool approval card for Bot runs (mirrors OpenBot's approval notice).
 * Supports Allow Once, Always Allow for this Bot, and Deny.
 */

import { ShieldAlert, Check, ShieldCheck, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import type { BotApprovalRequest } from '../../agents/types';
import type { ApprovalDecision } from '../../agents/utils/botRunner';

interface ApprovalCardProps {
  request: BotApprovalRequest;
  onDecide: (decision: ApprovalDecision) => void;
}

export function ApprovalCard({ request, onDecide }: ApprovalCardProps) {
  return (
    <div className="rounded-lg border border-amber-500/40 bg-card text-card-foreground p-4 shadow-sm space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2">
          <ShieldAlert className="h-4 w-4 text-amber-500 shrink-0" />
          <span className="font-semibold text-sm text-foreground">
            {request.botName} wants to run <code className="font-mono">{request.toolName}</code>
          </span>
        </div>
        <Badge variant="outline" className="text-xs">
          Approval Required
        </Badge>
      </div>

      <p className="text-xs text-muted-foreground">{request.reason}</p>

      <pre className="max-h-40 overflow-auto rounded-md border border-border bg-muted/40 p-2.5 text-xs font-mono text-foreground">
        {JSON.stringify(request.args, null, 2)}
      </pre>

      <div className="flex flex-wrap items-center gap-2 pt-1">
        <Button size="sm" onClick={() => onDecide('allow-once')} className="gap-1.5">
          <Check className="h-3.5 w-3.5" />
          Allow once
        </Button>
        <Button
          size="sm"
          variant="secondary"
          onClick={() => onDecide('always-allow')}
          className="gap-1.5"
        >
          <ShieldCheck className="h-3.5 w-3.5" />
          Always allow for {request.botName}
        </Button>
        <Button size="sm" variant="outline" onClick={() => onDecide('deny')} className="gap-1.5">
          <X className="h-3.5 w-3.5" />
          Deny
        </Button>
      </div>
    </div>
  );
}
