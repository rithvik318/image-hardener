import { readFileSync } from 'node:fs';
import path from 'node:path';

interface Config {
  manifest: ServiceManifest;
  env: Record<string, string>;
  flags: Record<string, string | boolean>;
}

interface ServiceManifest {
  services: Array<{ name: string; path: string; port: number; runtime: string; healthPath: string }>;
}

const defaultTirionHome = path.join(require('os').homedir(), '.tirion');
const envVars = ['SONAR_TOKEN', 'SONAR_ORG', 'SONAR_PROJECT_KEY', 'SONAR_HOST_URL', 'TIRION_HOME'];
const cliFlags = process.argv.slice(2).reduce((flags, arg) => {
  if (arg.startsWith('--')) {
    const [key, value] = arg.slice(2).split('=');
    flags[key] = value || true;
  }
  return flags;
}, {} as Record<string, string | boolean>);

const manifestPath = path.resolve('../services/manifest.json');

export const config: Config = {
  manifest: JSON.parse(readFileSync(manifestPath, 'utf8')),
  env: envVars.reduce((acc, varName) => {
    acc[varName] = process.env[varName] || (varName === 'TIRION_HOME' ? defaultTirionHome : '');
    return acc;
  }, {} as Record<string, string>),
  flags: cliFlags,
};
