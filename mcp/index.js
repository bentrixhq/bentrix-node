'use strict';
/*
 * Bentrix's JavaScript client of a running Bentrix (MCP): every capability of the catalogue, typed,
 * under client.<domain> (generated.js), over the hand-written connection (client.js).
 *
 *   const { connect, openBench, Scenario } = require('bentrix/mcp');
 *
 *   async function main() {
 *     const b = await connect(); // Finds the running application, pairs and connects.
 *     const state = await b.workspace.getState();
 *     const bench = await openBench(b); // The selected workbench: bench.buy(0.1, { sl }), bench.step('H1').
 *     const s = new Scenario('SYN-DEMO').trend({ strength: 0.4 }); // A scenario from code.
 *     await s.validate(b);
 *   }
 *
 *   main();
 */
const runtime = require('./client.js');
const { Bentrix, CATALOGUE_VERSION, CATALOGUE_DIGEST } = require('./generated.js');
const { Answer, Bench, Refused, openBench } = require('./bench.js');
const forecast = require('./forecast.js');
const output = require('./output.js');
// A scenario from code, its builders generated from the registry of scenario components.
const scenario = require('./scenario.js');

/**
 * Open a connection: connect({ url, token }) uses exactly what it is given; connect() finds the running
 * application through endpoint.json in Bentrix's agents folder (agentsFolder overrides where) and pairs
 * with it under name (BENTRIX_AGENT_NAME, else this script's name).
 */
async function connect({ url, token, agentsFolder, name, key, ...opts } = {}) {
  if (!url || !token) ({ url, token } = await runtime.discover({ agentsFolder, name, key }));
  const b = new Bentrix(url, token, opts);
  if (opts.checkVersion !== false) await b.verifyCatalogue();
  return b;
}

module.exports = { connect, openBench, Answer, Bench, Refused, Bentrix, CATALOGUE_VERSION, CATALOGUE_DIGEST, forecast, output, scenario };
// **Every name, one assignment each**: an ES `import { ToolError } from 'bentrix/mcp'` reads a CommonJS module's names by looking at its text
// (Node's cjs-module-lexer), and a spread (`...runtime`) or a `name: scenario.name` property is not seen - so the first version of this file, which spread the
// runtime's names and mapped the scenario's, let an ES module import 12 of its 46 names. `test/typings.test.js` holds the two lists equal.
module.exports.Client = runtime.Client;
module.exports.Job = runtime.Job;
module.exports.plain = runtime.plain;
module.exports.expandTemplate = runtime.expandTemplate;
module.exports.agentsDir = runtime.agentsDir;
module.exports.currentAgentsDir = runtime.currentAgentsDir;
module.exports.readEndpoint = runtime.readEndpoint;
module.exports.readSecret = runtime.readSecret;
module.exports.pair = runtime.pair;
module.exports.discover = runtime.discover;
module.exports.defaultName = runtime.defaultName;
module.exports.BentrixError = runtime.BentrixError;
module.exports.RpcError = runtime.RpcError;
module.exports.ToolError = runtime.ToolError;
module.exports.CallTimeout = runtime.CallTimeout;
module.exports.Rewound = runtime.Rewound;
module.exports.NotRunning = runtime.NotRunning;
module.exports.PairingRefused = runtime.PairingRefused;
module.exports.IncompatibleCatalogue = runtime.IncompatibleCatalogue;
module.exports.JobFailed = runtime.JobFailed;
module.exports.PROTOCOL_VERSION = runtime.PROTOCOL_VERSION;
module.exports.ENDPOINT_FILE = runtime.ENDPOINT_FILE;
module.exports.SECRET_FILE = runtime.SECRET_FILE;
module.exports.POINTER_FILE = runtime.POINTER_FILE;
module.exports.BUSY = runtime.BUSY;
module.exports.BUSY_RETRIES = runtime.BUSY_RETRIES;
module.exports.BUSY_WAIT_MAX_MS = runtime.BUSY_WAIT_MAX_MS;
module.exports.Scenario = scenario.Scenario;
module.exports.Clock = scenario.Clock;
module.exports.Duration = scenario.Duration;
module.exports.Blend = scenario.Blend;
module.exports.Track = scenario.Track;
module.exports.Factor = scenario.Factor;
module.exports.Group = scenario.Group;
module.exports.ScenarioSet = scenario.ScenarioSet;
module.exports.Curriculum = scenario.Curriculum;
module.exports.Space = scenario.Space;
