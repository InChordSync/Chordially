/** @type {import('jest').Config} */
module.exports = {
  preset: 'jest-expo',
  setupFilesAfterFramework: ['<rootDir>/apps/mobile/setupTests/global-mocks.js'],
}