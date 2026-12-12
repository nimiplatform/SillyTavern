// Type-check the adaptation and the complete upstream modules it changes.
// Other upstream files supply types and keep their own ESLint and Jest checks.
import path from 'node:path';
import ts from 'typescript';

const host = {
    ...ts.sys,
    getCanonicalFileName: name => ts.sys.useCaseSensitiveFileNames ? name : name.toLowerCase(),
    getNewLine: () => ts.sys.newLine,
};

function check(configPath, include) {
    const file = path.resolve(configPath);
    const config = ts.readConfigFile(file, ts.sys.readFile);
    if (config.error) throw new Error(ts.formatDiagnostics([config.error], host));

    const project = ts.parseJsonConfigFileContent(
        { ...config.config, include }, ts.sys, path.dirname(file),
        { allowJs: true, checkJs: true, skipLibCheck: false, noEmit: true }, file,
    );
    const program = ts.createProgram(project.fileNames, project.options);
    const diagnostics = [
        ...project.errors, ...program.getOptionsDiagnostics(), ...program.getGlobalDiagnostics(),
        ...program.getSyntacticDiagnostics(),
    ];
    for (const name of project.fileNames) {
        diagnostics.push(...program.getSemanticDiagnostics(program.getSourceFile(name)));
    }
    console.log(`${configPath}: ${project.fileNames.length} source and test files`);
    if (diagnostics.length) {
        console.error(ts.formatDiagnostics(diagnostics, host));
        process.exitCode = 1;
    }
}

check('jsconfig.json', [
    'index.d.ts', 'capacitor.config.ts', 'src/electron/*.ts', 'src/electron/*.cts', 'src/electron/*.mjs',
    'src/**/nimi-*.js', 'scripts/nimi-*.mjs', 'scripts/check-nimi-types.mjs',
    'server.js', 'src/server-main.js', 'src/server-startup.js', 'src/middleware/webpack-serve.js',
    'src/endpoints/chats.js', 'src/endpoints/vectors.js',
    'tests/mock-server.test.js', 'tests/nimi-*.test.js', 'tests/nimi-web/*.mjs',
]);
check('public/jsconfig.json', [
    'global.d.ts', 'scripts/nimi/*.js', 'scripts/nimi/*.jsx', 'scripts/nimi/*.d.ts', 'scripts/extensions/*/nimi.js',
    'script.js', 'scripts/RossAscends-mods.js', 'scripts/backgrounds.js', 'scripts/custom-request.js',
    'scripts/extensions.js', 'scripts/group-chats.js', 'scripts/itemized-prompts.js', 'scripts/login.js',
    'scripts/message-formatter.js', 'scripts/openai.js', 'scripts/reasoning.js', 'scripts/samplerSelect.js',
    'scripts/tokenizers.js', 'scripts/tool-calling.js', 'scripts/user.js', 'scripts/utils.js',
    'scripts/extensions/caption/index.js', 'scripts/extensions/expressions/index.js',
    'scripts/extensions/memory/index.js', 'scripts/extensions/quick-reply/src/AutoExecuteHandler.js',
    'scripts/extensions/shared.js', 'scripts/extensions/stable-diffusion/index.js',
    'scripts/extensions/translate/index.js', 'scripts/extensions/tts/index.js', 'scripts/extensions/vectors/index.js',
]);
