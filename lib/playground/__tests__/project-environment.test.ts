import {workspaceProjectEnvironment} from '../project-environment';

it('allows local development to opt into production while isolating hosted previews', () => {
  expect(workspaceProjectEnvironment({NODE_ENV: 'development'})).toBe('preview');
  expect(workspaceProjectEnvironment({NODE_ENV: 'development', WORKSPACE_PROJECT_ENV: 'production'})).toBe('production');
  expect(workspaceProjectEnvironment({NODE_ENV: 'development', VERCEL_ENV: 'preview', WORKSPACE_PROJECT_ENV: 'production'})).toBe('preview');
  expect(workspaceProjectEnvironment({NODE_ENV: 'production', WORKSPACE_PROJECT_ENV: 'production'})).toBe('preview');
  expect(workspaceProjectEnvironment({NODE_ENV: 'production', VERCEL_ENV: 'production', WORKSPACE_PROJECT_ENV: 'preview'})).toBe('production');
});
