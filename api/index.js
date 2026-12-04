'use strict';

const { handleRequest } = require('../lib/app');

module.exports = (req, res) => {
  return handleRequest(req, res);
};
