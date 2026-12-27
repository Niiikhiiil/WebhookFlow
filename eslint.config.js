import ts from 'typescript-eslint'
export default [{ignores:['**/.next/**','**/dist/**']},{files:['**/*.ts','**/*.tsx'],languageOptions:{parser:ts.parser},rules:{'no-unreachable':'error','no-dupe-keys':'error','no-constant-condition':'error','no-eval':'error','no-var':'error'}}]
