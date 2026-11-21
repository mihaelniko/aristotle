import path from 'node:path';
import { defineConfig } from 'vitest/config';

const isWorkspaceRoot =
  path.resolve(process.cwd()) === path.resolve(import.meta.dirname);

export const workspaceProjects = ['packages/*', 'apps/*', 'evals/*'];

export default defineConfig({
  test: {
    projects: isWorkspaceRoot ? workspaceProjects : ['.'],
    exclude: ['**/node_modules/**', '**/dist/**', 'tests/e2e/**'],
  },
});
