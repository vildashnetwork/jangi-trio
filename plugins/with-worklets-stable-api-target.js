const { withDangerousMod } = require('@expo/config-plugins');
const fs = require('node:fs/promises');
const path = require('node:path');

const anchor = 'use_expo_common(expo-modules-worklets)';

module.exports = function withWorkletsStableApiTarget(config) {
  return withDangerousMod(config, [
    'android',
    async (config) => {
      const cmakePath = path.join(
        config.modRequest.projectRoot,
        'node_modules',
        'expo-modules-core',
        'android',
        'cmake',
        'worklets.cmake'
      );
      const workletsCmakePath = path.join(
        config.modRequest.projectRoot,
        'node_modules',
        'react-native-worklets',
        'android',
        'CMakeLists.txt'
      );
      const source = await fs.readFile(cmakePath, 'utf8');
      if (source.includes('WORKLETS_STABLE_API_TARGET')) return config;
      if (!source.includes(anchor)) {
        throw new Error(`Could not apply Worklets API target to ${cmakePath}`);
      }

      const workletsSource = await fs.readFile(workletsCmakePath, 'utf8');
      const target = workletsSource.match(
        /target_compile_definitions\s*\(\s*worklets\s+PRIVATE\s+"WORKLETS_STABLE_API_TARGET=\\"([^"\\]+)\\""\s*\)/s
      );
      if (!target) {
        throw new Error(`Could not find Worklets API target in ${workletsCmakePath}`);
      }

      const compileDefinition = `target_compile_definitions(
  expo-modules-worklets
  PRIVATE
  "WORKLETS_STABLE_API_TARGET=\\"${target[1]}\\""
)`;
      await fs.writeFile(cmakePath, source.replace(anchor, `${anchor}\n\n${compileDefinition}`));
      return config;
    },
  ]);
};
