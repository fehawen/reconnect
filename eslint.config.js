import eslint from '@eslint/js'
import tseslint from 'typescript-eslint'

export default tseslint.config(
    {
        ignores: ['README', '**/dist/**', '**/node_modules/**', 'data/**', 'test-results/**']
    },
    { ...eslint.configs.recommended, files: ['**/*.ts', '**/*.tsx'] },
    tseslint.configs.recommended
)
