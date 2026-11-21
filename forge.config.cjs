module.exports = {
  packagerConfig: {
    asar: true,
    executableName: 'QuizLAN',
    ignore: [
      /^\/\.git(\/|$)/,
      /^\/test(\/|$)/,
      /^\/README\.md$/,
      /^\/package-lock\.json$/,
      /^\/RUN_QUIZELAN\.bat$/
    ]
  },
  makers: [
    {
      name: '@electron-forge/maker-squirrel',
      config: { name: 'quizlan' }
    }
  ]
};
