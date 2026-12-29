import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['.wrangler/**'] },
  ...tseslint.configs.recommended,
  {
    files: ['**/*.ts'],
    languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } },
    rules: { '@typescript-eslint/no-floating-promises': 'error' },
  },
  {
    // La sala no sabe dónde se ejecuta: la hora y el azar le llegan de fuera.
    files: ['src/room.ts', 'src/code.ts', 'src/protocol.ts'],
    rules: {
      'no-restricted-globals': ['error', 'Date', 'performance', 'crypto', 'process', 'setTimeout', 'setInterval'],
      'no-restricted-properties': ['error', { object: 'Math', property: 'random' }],
    },
  },
);
