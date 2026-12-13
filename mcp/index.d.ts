// Bentrix's JavaScript client of a running Bentrix (MCP): the declarations of what `index.js` exports -
// `import { connect } from 'bentrix/mcp'`.
import { Bentrix } from './generated';

export * from './client';
export * from './generated';
export * from './bench';
export { Scenario, Clock, Duration, Blend, Track, Factor, Group, ScenarioSet, Curriculum, Space } from './scenario';
export * as scenario from './scenario';

/** What `connect` takes: `url` and `token` together are used exactly as given; otherwise the running application is found through the agents folder. */
export interface ConnectOptions {
  url?: string;
  token?: string;
  /** Where Bentrix's agents folder is, when it is not the default. */
  agentsFolder?: string;
  /** The name this script pairs under (BENTRIX_AGENT_NAME, else the script's own name). */
  name?: string;
  /** A key made on this computer (Settings > Agents > Add an agent), presented as the bearer: nothing is paired and local.secret is not read. Empty is BENTRIX_AGENT_KEY, else a pairing. Keep it in your own secret store, never in a repository. */
  key?: string;
  /** Pass `false` to skip the check that the application speaks this client's catalogue version. */
  checkVersion?: boolean;
  catalogueVersion?: string;
  timeoutMs?: number;
}

/** Open a connection: `connect()` finds the running application and pairs with it. */
export declare function connect(opts?: ConnectOptions): Promise<Bentrix>;

/**
 * The forecast and output helpers (`forecast.js`, `output.js`). Their declarations come with the typed answers of the next step; until then their members
 * are not described here.
 */
export declare const forecast: { readonly [name: string]: any };
export declare const output: { readonly [name: string]: any };
