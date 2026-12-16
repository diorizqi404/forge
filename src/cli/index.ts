#!/usr/bin/env bun
import { dispatchCommand } from '../core/commands/dispatcher.ts';
import { ForgeOrchestrator } from '../core/orchestrator.ts';
import { startInteractiveTerminal } from './tui.ts';

async function main() {
  const args = process.argv.slice(2);
  const orchestrator = new ForgeOrchestrator();

  try {
    // Interactive mode if no arguments or `forge chat`
    if (args.length === 0 || (args.length === 1 && args[0] === 'chat')) {
      const projects = orchestrator.listProjects();
      const defaultSlug = projects[0]?.slug ?? null;
      await startInteractiveTerminal(orchestrator, defaultSlug);
      return;
    }

    // Check optional `--project <slug>` flag
    let activeSlug: string | null = orchestrator.listProjects()[0]?.slug ?? null;
    const cleanedArgs: string[] = [];
    for (let i = 0; i < args.length; i++) {
      if (args[i] === '--project' && args[i + 1]) {
        activeSlug = args[i + 1];
        i++;
      } else {
        cleanedArgs.push(args[i]);
      }
    }

    const rawLine = `forge ${cleanedArgs.map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(' ')}`;
    const result = await dispatchCommand({
      orchestrator,
      rawLine,
      activeProjectSlug: activeSlug,
    });

    if (result.output) {
      if (result.ok) {
        console.log(result.output);
      } else {
        console.error(result.output);
      }
    }
    if (!result.ok) {
      process.exitCode = 1;
    }
  } finally {
    orchestrator.close();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
