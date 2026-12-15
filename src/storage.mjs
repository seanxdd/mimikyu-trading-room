import fs from 'node:fs';
import path from 'node:path';
import { createInitialState } from './engine.mjs';

export const DEFAULT_LEDGER_PATH = path.resolve(process.cwd(), 'data/ledger.json');

export function loadLedger(filePath = DEFAULT_LEDGER_PATH) {
  if (fs.existsSync(filePath)) {
    const raw = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(raw);
  }
  const initial = createInitialState();
  saveLedger(initial, filePath);
  return initial;
}

export function saveLedger(state, filePath = DEFAULT_LEDGER_PATH) {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  fs.writeFileSync(filePath, JSON.stringify(state, null, 2), 'utf8');
}
