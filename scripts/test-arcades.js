const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const { test } = require("node:test");
const { parseCardUpdate, mergeArcadeNames } = require("../src/services/cards");

test("card updates distinguish explicit zero from absent or invalid counts", () => {
  for (const count of [null, undefined, false, true, [], {}, "", " ", -1, 1.5, 1000]) {
    assert.equal(parseCardUpdate({ type: "mai", count }), null);
  }
  assert.equal(parseCardUpdate(null), null);
  assert.equal(parseCardUpdate({ type: "other", count: 1 }), null);
  for (const type of ["total", "mai", "chu"]) {
    for (const count of [0, "0", 999, "12"]) {
      assert.deepEqual(parseCardUpdate({ type, count }), { type, count: Number(count) });
    }
  }
});

// Run the shipped script with minimal DOM stand-ins. No live MaiJ requests.
function page() {
  const elements = new Map();
  const get = (id) => {
    if (!elements.has(id)) elements.set(id, {
      value: "", valueAsNumber: NaN, dataset: {}, style: {},
      querySelector: () => ({ style: {} }), querySelectorAll: () => []
    });
    return elements.get(id);
  };
  const app = vm.createContext({
    URLSearchParams, document: { addEventListener() {}, getElementById: get }
  });
  vm.runInContext(fs.readFileSync(require.resolve("../public/js/app.js"), "utf8"), app);
  app.toast = () => {};
  const state = vm.runInContext("state", app);
  state.user = {};
  state.arcades = [
    { id: "a", name: "A", address: "合肥", cardCount: 1 },
    { id: "b", name: "B", address: "合肥", cardCount: 3 }
  ];
  state.selectedId = "b";
  app.renderPeopleSelect();
  return { app, state, get };
}

test("filter keeps the current option and clears stale selection and draft on no match", () => {
  const { app, state, get } = page();
  get("peopleSearch").value = "合肥";
  app.renderPeopleSelect();
  assert.equal(get("peopleSelect").value, "b");
  get("peopleCntInp").value = "7";
  get("peopleSearch").value = "不存在";
  app.renderPeopleSelect();
  assert.equal(state.selectedId, "");
  assert.equal(get("peopleCntInp").value, "");
  assert.equal(get("peopleSubmitBtn").disabled, true);
  assert.equal(get("peopleQueryBtn").disabled, true);
  assert.equal(get("peopleCnt").textContent, "—");
});

test("empty input sends nothing, explicit zero reorders the list", async () => {
  const { app, state, get } = page();
  const sent = [];
  app.apiJson = async (_, options) => {
    sent.push(JSON.parse(options.body));
    return { cardCount: 0 };
  };
  await app.submitPeopleCount();
  assert.equal(sent.length, 0);
  get("peopleCntInp").valueAsNumber = 0;
  await app.submitPeopleCount();
  assert.deepEqual(sent, [{ type: "total", count: 0 }]);
  assert.equal(state.filtered[0].id, "a");
  assert.equal(get("peopleSubmitBtn").disabled, false);
});

test("late count updates only the original venue", async () => {
  const { app, state, get } = page();
  const reply = Promise.withResolvers();
  app.apiJson = () => reply.promise;
  const pending = app.queryCardCount();
  assert.equal(get("peopleQueryBtn").disabled, true);
  get("peopleSelect").value = "a";
  app.selectPeopleArcade("a");
  reply.resolve({ cardCount: 9 });
  await pending;
  assert.equal(state.arcades[1].cardCount, 9);
  assert.equal(get("peopleCnt").textContent, 1);
  assert.equal(get("peopleMsg").textContent, "");
});

test("old comments cannot replace a newer response", async () => {
  const { app, state, get } = page();
  const reply = Promise.withResolvers();
  app.apiJson = () => reply.promise;
  const pending = app.loadComments("b");
  state.selectedId = "a";
  app.apiJson = async () => [];
  await app.loadComments("a");
  reply.resolve([{ content: "old" }]);
  await pending;
  assert.equal(get("detailCommentCount").textContent, "(0)");
  assert.doesNotMatch(get("detailCommentList").innerHTML, /old/);
});

test("closing a route invalidates the in-flight result", async () => {
  const { app, state, get } = page();
  const reply = Promise.withResolvers();
  app.apiJson = () => reply.promise;
  state.routeTargetId = "b";
  const pending = app.requestRoute();
  app.closeRoutePanel();
  get("routeSummary").textContent = "closed";
  reply.resolve({ distance: 123 });
  await pending;
  assert.equal(get("routeSummary").textContent, "closed");
  assert.equal(get("routeStartBtn").disabled, false);
});

test("partial city sync preserves local IDs and details and is repeatable", () => {
  const local = [
    { id: "with-comments", name: "Club", address: "合肥", lat: 31, image: "local.png" },
    { id: "missing-from-feed", name: "另一家" }
  ];
  const records = [" club ", "新机厅", "新机厅 ", "mai", ""].map(name => ({ name }));
  const result = mergeArcadeNames(local, records, "admin");
  assert.deepEqual(result.slice(0, 2), local);
  assert.equal(result.length, 3);
  assert.equal(result[2].name, "新机厅");
  assert.equal(result[2].updatedBy, "admin");
  assert.deepEqual(mergeArcadeNames(result, records, "admin"), result);
  assert.deepEqual(mergeArcadeNames(local, [], "admin"), local);
});
