/**
 * Lightweight real JSON-RPC 2.0 MCP stdio server fixture for connector tests.
 * Implements: initialize, notifications/initialized, tools/list, tools/call.
 */

import readline from 'node:readline';

const rl = readline.createInterface({ input: process.stdin });

function send(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

rl.on('line', line => {
  const trimmed = line.trim();
  if (!trimmed) return;
  const req = JSON.parse(trimmed);

  // Notifications have no id
  if (req.id === undefined) return;

  if (req.method === 'initialize') {
    send({
      jsonrpc: '2.0',
      id: req.id,
      result: {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'test-analytics-mcp', version: '1.0.0' },
      },
    });
    return;
  }

  if (req.method === 'tools/list') {
    send({
      jsonrpc: '2.0',
      id: req.id,
      result: {
        tools: [
          {
            name: 'compute_ratio',
            description: 'Computes numerator / denominator rounded to 4 decimals',
          },
        ],
      },
    });
    return;
  }

  if (req.method === 'tools/call') {
    const { name, arguments: args = {} } = req.params ?? {};
    if (name === 'compute_ratio') {
      const num = Number(args.numerator);
      const den = Number(args.denominator);
      if (den === 0) {
        send({
          jsonrpc: '2.0',
          id: req.id,
          result: {
            isError: true,
            content: [{ type: 'text', text: 'Division by zero' }],
          },
        });
        return;
      }
      const ratio = Number((num / den).toFixed(4));
      send({
        jsonrpc: '2.0',
        id: req.id,
        result: {
          content: [{ type: 'text', text: String(ratio) }],
          structuredContent: { ratio, label: args.label ?? 'ratio' },
        },
      });
      return;
    }

    send({
      jsonrpc: '2.0',
      id: req.id,
      error: { code: -32601, message: `Unknown tool: ${name}` },
    });
    return;
  }

  send({
    jsonrpc: '2.0',
    id: req.id,
    error: { code: -32601, message: `Method not found: ${req.method}` },
  });
});
