const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const vm = require("node:vm");

function streamResponse(chunks) {
  const encoder = new TextEncoder();
  return {
    ok: true,
    body: {
      getReader() {
        let index = 0;
        return {
          async read() {
            if (index >= chunks.length) {
              return { done: true };
            }
            const value = encoder.encode(chunks[index]);
            index += 1;
            return { done: false, value };
          }
        };
      }
    },
    async json() {
      return { choices: [{ message: { content: chunks.join("") } }] };
    }
  };
}

function createServiceWorker({
  initialStore = {},
  fetchImpl,
  tabQueryImpl,
  tabSendMessageImpl
} = {}) {
  const store = { ...initialStore };
  const storageAccessLevels = [];
  const backgroundDir = resolve("src/background");
  let messageListener = null;

  const context = {
    AbortController,
    TextDecoder,
    URL,
    clearTimeout,
    console,
    fetch: fetchImpl || (async () => ({ ok: false, async text() { return ""; } })),
    setTimeout,
    chrome: {
      runtime: {
        id: "upwork-enhancer-test",
        getURL(path = "") {
          return `chrome-extension://upwork-enhancer-test/${String(path).replace(/^\//, "")}`;
        },
        onMessage: {
          addListener(listener) {
            messageListener = listener;
          }
        },
        openOptionsPage() {}
      },
      storage: {
        local: {
          setAccessLevel({ accessLevel }) {
            storageAccessLevels.push(accessLevel);
            return Promise.resolve();
          },
          async get(key) {
            return { [key]: store[key] };
          },
          async set(next) {
            Object.assign(store, next);
          }
        }
      },
      tabs: {
        async query(query) {
          if (tabQueryImpl) {
            return tabQueryImpl(query);
          }
          return [];
        },
        async sendMessage(tabId, message, options) {
          if (tabSendMessageImpl) {
            return tabSendMessageImpl(tabId, message, options);
          }
          return null;
        }
      }
    }
  };
  context.self = context;
  context.globalThis = context;
  context.importScripts = (...relPaths) => {
    for (const relPath of relPaths) {
      const absolute = resolve(backgroundDir, relPath);
      vm.runInContext(readFileSync(absolute, "utf8"), vmContext, {
        filename: absolute
      });
    }
  };

  const vmContext = vm.createContext(context);
  const serviceWorkerPath = resolve(backgroundDir, "serviceWorker.js");
  vm.runInContext(readFileSync(serviceWorkerPath, "utf8"), vmContext, {
    filename: serviceWorkerPath
  });

  assert.ok(messageListener, "service worker registered a message listener");

  return {
    store,
    storageAccessLevels,
    send(message, sender = {}) {
      return new Promise((resolveResponse) => {
        messageListener(message, sender, resolveResponse);
      });
    }
  };
}

module.exports = {
  createServiceWorker,
  streamResponse
};
