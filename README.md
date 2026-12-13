# Bentrix SDK for JavaScript

The JavaScript client of [Bentrix](https://bentrix.net) — charts, a replay laboratory and trading through your own MetaTrader — for a program or an agent.

It finds the Bentrix running on this computer through the agents folder Bentrix writes at every start, pairs with it under the name you give — the name you see in ☰ › Settings › **Agents**, where the pairing's permissions are set — and calls every tool of Bentrix's capability catalogue over MCP. Nothing is typed: no address, no key.

The client is generated from the catalogue of the Bentrix release it came with, and checks when it connects that the running Bentrix serves the same major version.

## What you need

Node.js 16 or later, and Bentrix open on the same computer. The client depends on nothing.

## Install

```bash
npm install bentrix
```

Or from a clone of this repository, by its path: `require('./bentrix-node')` in place of `require('bentrix')` below.

## Connect

```javascript
const { connect } = require('bentrix');
const { ToolError } = require('bentrix/mcp');

(async () => {
  const b = await connect({ name: 'my-agent' });
  const state = await b.workspace.getState({});
  const bench = state.laboratories[0].benches[0].uri;
  const [home, owner, , name] = bench.replace('bentrix://', '').split('/');
  const book = await b.trade.book({ home, owner, bench: name });
  console.log(book.positions.length, 'positions open');
})();
```

A call takes `{ signal }` after its arguments (`await b.trade.orderMarket({ ... }, { signal: AbortSignal.timeout(2000) })`); a cancelled call may have been carried out and is never sent again, so read the book before sending an order again.

TypeScript declarations are beside the code (`mcp/generated.d.ts`, `index.d.ts`).

`connect({ key: 'bxk_...' })` - or `BENTRIX_AGENT_KEY` - presents a key made on this computer (Settings › Agents › Add an agent, or one made on your account page): the key is the bearer, nothing is paired and `local.secret` is not read. Keep a key in your own secret store, never in a repository; it is the whole of the agent's access, and Settings › Agents lists it, narrows it and revokes it.

A key made on **another** computer (`bxr_...`, from that computer's Settings › Agents › Add an agent) goes through the engine library, `libbentrix`, which Bentrix's installer puts in its folder (`BENTRIX_FFI` names the file and `BENTRIX_FFI_DIR` its folder, if it is elsewhere): the library opens a sealed link to that computer and this client talks to it through a door on this one, so no application needs to run here. The same `key` argument and `BENTRIX_AGENT_KEY` carry it; the link ends with the process.

## The engine in your own process

`require('bentrix')` — `Local` and the Gym's `TradingEnv` — runs Bentrix's engine inside your program, with no window, through the FFI package `koffi`:

```bash
npm install bentrix koffi
```

```javascript
const { Local, TradingEnv } = require('bentrix');
```

The engine is Bentrix's own library, `libbentrix`, which Bentrix's installer puts in its folder (`%LOCALAPPDATA%\Programs\BENTRIX\libbentrix.dll` on Windows) and the binding finds there; `BENTRIX_FFI` (the file) or `BENTRIX_FFI_DIR` (its folder) names another. It runs for a computer signed in to Bentrix with Plus or Pro; with Free, connect to the running application as above.

## Changes

**0.3.906** - the Node client's names follow JavaScript and a workbench's answers are typed. The old spelling of an argument keeps working for one release; what does not is listed first.

Breaks:

- `bench.bars()` answers candle objects `{ time, open, high, low, close, volume }`. It answered the rows as the server sends them (`[time, open, high, low, close, volume]`), so `row[4]` is now `candle.close`.
- The package has an `exports` map naming `bentrix`, `bentrix/mcp` and `bentrix/package.json`, and nothing else: a deep import such as `require('bentrix/mcp/client.js')` is refused.
- In the declarations a workbench's members answer records where they answered `any`: `positions()` is `Promise<Position[]>`, `orders()` `Promise<Order[]>`, `account()` `Promise<Account>`, `deals()` `Promise<Deal[]>`, `events()` `Promise<Event[]>`, `quote()` `Promise<Quote | null>`, `step()` `Promise<Candle | null>`, `bars()` `Promise<Candle[]>`; `bench.pending(kind)` takes an `OrderKind` and `bench.preview(side)` a `Side`. At run time these answer the same objects as before (`bars()` apart); TypeScript code that read a key a record does not have stops compiling.
- The application's catalogue is on a new major line (5; it was 4), and a client refuses an application on another major line (`connect` checks it): install the SDK that matches the application. In the new line a few arguments of `marketwatch_set_view`, `settings_set` and `settings_get` that served a market view Bentrix no longer offers were removed; the methods this SDK generates follow, and the application refuses a removed argument.

Still works for one release:

- A tool's arguments are camelCase: `expiresMs`, `stopLimit`, `episodeBars` (they were the wire's `expires_ms`, `stop_limit`, `episode_bars`). The wire's spelling still works and prints a `DeprecationWarning` once; the declarations mark it `@deprecated`. In the declarations a required key is listed first.
- `require('bentrix/mcp')` still exports the client's names (`connect`, `openBench`, `Bentrix`, `ToolError` and the rest). `require('bentrix')` exports `connect` and `Bentrix` too, beside `Local`, `TradingEnv` and `open` (the engine in your process).

New: every call of the client takes `{ signal }` (a workbench's members, `bench.buy(...)` and the rest, do not carry one yet); a client is disposable (`using client = await connect()` where the runtime has `Symbol.dispose`); `connect({ key })` (or `BENTRIX_AGENT_KEY`): a key is the bearer and nothing is paired, and a key for another computer (`bxr_...`) is carried by the engine library's link; `connect()` follows the account's agents folder when a signed-in Bentrix points at it (`currentAgentsDir()`); the Scenario, Copy, Curriculum and Space builders.

## Documentation

Every method, its arguments, the permission it needs and what it answers: **https://bentrix.net/en/docs/sdk/javascript/**

## Licence

MIT — see [LICENSE](https://github.com/bentrixhq/bentrix-node/blob/main/LICENSE). It covers this source code only: Bentrix's engine library (`libbentrix`) and the Bentrix application are Bentrix's own, under their own terms.
