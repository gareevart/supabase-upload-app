export function workspaceProjectEnvironment(env: NodeJS.ProcessEnv = process.env): 'preview' | 'production' {
  if (env.VERCEL_ENV === 'production') return 'production';
  if (env.NODE_ENV === 'development' && !env.VERCEL_ENV && env.WORKSPACE_PROJECT_ENV === 'production') {
    return 'production';
  }
  return 'preview';
}
