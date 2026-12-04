// Regenera tests/fixtures/motor-esperado.json (la huella del resultado del motor) cuando un cambio del motor es a
// propósito. Uso: npm run motor:esperado. Después revisá qué días cambiaron antes de aceptarlo.
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const r = spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", "--test", "tests/motor.test.js"],
  { cwd: raiz, stdio: "inherit", env: { ...process.env, ACTUALIZAR_ESPERADO: "1" } });
process.exit(r.status ?? 1);
