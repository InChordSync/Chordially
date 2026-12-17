const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

// 1. Root for workspace packages
const root = __dirname;

// 2. Watch folders so Metro watches workspace packages
const config = getDefaultConfig(root);
config.watchFolders = [
  path.join(root, 'packages'),
  path.join(root, 'apps'),
];

module.exports = config;
