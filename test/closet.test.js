import assert from "assert";
import {
  LS_CLOSET_KEY,
  LS_CLOSET_LOG_KEY,
  loadClosetState,
  saveClosetState,
  wearClothingItems,
  unwearClothingItem,
  markItemsAsLaundry,
  updateClothingItem,
  addClothingItems,
  deleteClothingItem,
  analyzeClosetHygiene,
  summarizeCloset,
  parseClothingList,
  refreshDailyStatus,
  mergeCloset,
  mergeClosetFromCloud,
  closetPayload,
  setItemPhoto,
  getItemPhoto,
  mergeClosetPhotosFromCloud,
  nextClothingCode,
  maxUsesOf,
  detectCategory
} from "../src/services/closetStore.js";
import { sanitizeDetectedItems, detectClothesInPhoto } from "../src/services/closetAi.js";
import { planWorkRotation, saveWorkConfig, loadWorkConfig, mergeWorkConfigFromCloud } from "../src/services/closetWork.js";

// Mock localStorage for Node environment
const localStorageMock = (() => {
  let store = {};
  return {
    getItem: (key) => (key in store ? store[key] : null),
    setItem: (key, value) => { store[key] = String(value); },
    removeItem: (key) => { delete store[key]; },
    clear: () => { store = {}; }
  };
})();
global.localStorage = localStorageMock;

console.log("Running Closet Store Unit Tests...");

// 1. A new closet starts empty (no sample clothes)
localStorage.clear();
let st = loadClosetState();
assert.strictEqual(st.items.length, 0, "New closet starts empty");
assert.strictEqual(st.log.length, 0);

// 2. Old sample items that were never used are cleaned once
localStorage.clear();
localStorage.setItem(LS_CLOSET_KEY, JSON.stringify([
  { id: "c_box_1", code: "BOX-01", name: "Bóxer Negro Algodón", category: "boxer", status: "limpia", usageCount: 0, washCount: 0 },
  { id: "c_cam_1", code: "CAM-01", name: "Camiseta Blanca Básica", category: "camisa", status: "limpia", usageCount: 3, washCount: 1 },
  { id: "c_custom_1", code: "PAN-09", name: "Mi jean", category: "pantalon", status: "limpia", usageCount: 0, washCount: 0 }
]));
st = loadClosetState();
assert.deepStrictEqual(st.items.map(i => i.id).sort(), ["c_cam_1", "c_custom_1"], "Unused samples go away; used ones and real ones stay");

// 3. Writing a list turns into drafts with type, color and quantity
const drafts = parseClothingList("3 bóxers negros, polo blanco y jean azul\n2 pantalones azules\nzapatillas blancas\nmedias x2");
assert.strictEqual(drafts.length, 10);
assert.deepStrictEqual(drafts[0], { name: "bóxer negro", category: "boxer", color: "negro" });
assert.strictEqual(drafts[3].category, "camisa");
assert.strictEqual(drafts[4].category, "pantalon");
assert.strictEqual(drafts[5].name, "pantalón azul");
assert.strictEqual(drafts[7].category, "zapatos");
assert.strictEqual(drafts[8].category, "calcetines");

// 4. Adding items generates codes automatically
localStorage.clear();
st = loadClosetState();
let r = addClothingItems(drafts, st.items);
assert.strictEqual(r.items.length, 10);
assert.strictEqual(r.items[0].code, "BOX-01");
assert.strictEqual(r.items[2].code, "BOX-03");
assert.strictEqual(r.items[0].name, "Bóxer negro", "Name gets a capital letter");
assert.strictEqual(nextClothingCode("boxer", r.items), "BOX-04");
saveClosetState(r.items, st.log);
st = loadClosetState();
const boxer = st.items[0];
const jean = st.items.find(i => i.category === "pantalon");
const shoes = st.items.find(i => i.category === "zapatos");
assert.strictEqual(maxUsesOf(jean), 3);
assert.strictEqual(maxUsesOf(shoes), 0);

// 5. Wear clothes and get the repeat warning for underwear
let w = wearClothingItems([boxer.id, jean.id], st.items, st.log, "2025-05-10");
assert.strictEqual(w.items.find(i => i.id === boxer.id).status, "usada_hoy");
assert.strictEqual(w.items.find(i => i.id === boxer.id).usesSinceWash, 1);
assert.strictEqual(w.log.length, 2);
const w2 = wearClothingItems([boxer.id], w.items, w.log, "2025-05-11");
assert.strictEqual(w2.warnings.length, 1);
assert(w2.warnings[0].includes("2º día consecutivo"));

// 6. Marking the same item twice on one day does not double count
const w3 = wearClothingItems([jean.id], w.items, w.log, "2025-05-10");
assert.strictEqual(w3.items.find(i => i.id === jean.id).usageCount, 1);
assert.strictEqual(w3.log.length, 2);

// 7. Next day: underwear goes to the basket, the jean (3 uses) goes back to clean
const next = refreshDailyStatus(w.items, w.log, "2025-05-11");
assert.ok(next.changed);
assert.strictEqual(next.items.find(i => i.id === boxer.id).status, "sucia");
assert.strictEqual(next.items.find(i => i.id === jean.id).status, "limpia");
const same = refreshDailyStatus(w.items, w.log, "2025-05-10");
assert.strictEqual(same.changed, false, "Same day keeps 'puesta'");

// 8. Unwear removes today's mark
const un = unwearClothingItem(jean.id, w.items, w.log, "2025-05-10");
assert.strictEqual(un.log.length, 1);
assert.strictEqual(un.items.find(i => i.id === jean.id).status, "limpia");
assert.strictEqual(un.items.find(i => i.id === jean.id).usageCount, 0);

// 9. Washing resets uses and counts the wash
const washed = markItemsAsLaundry([boxer.id], next.items, "wash");
const wb = washed.find(i => i.id === boxer.id);
assert.strictEqual(wb.status, "limpia");
assert.strictEqual(wb.washCount, 1);
assert.strictEqual(wb.usesSinceWash, 0);

// 10. Summary per type
const sum = summarizeCloset(next.items, w.log, "2025-05-11");
assert.strictEqual(sum.total, 10);
assert.strictEqual(sum.dirty, 1);
assert.strictEqual(sum.byCategory.find(c => c.category.id === "boxer").total, 3);
assert.strictEqual(sum.byCategory.find(c => c.category.id === "boxer").clean, 2);

// 11. Hygiene analysis keeps working
const analysis = analyzeClosetHygiene(washed, w2.log, "2025-05-11");
assert.strictEqual(typeof analysis.cleanCount, "number");
assert.ok(analysis.hasBoxerToday);

// 12. Edit an item: name, color, uses before washing
const edited = updateClothingItem(jean.id, { name: "Jean favorito", color: "negro", maxUses: "4", note: "talla 32" }, st.items).find(i => i.id === jean.id);
assert.strictEqual(edited.name, "Jean favorito");
assert.strictEqual(edited.color, "negro");
assert.strictEqual(edited.maxUses, 4);
assert.strictEqual(edited.note, "talla 32");
assert.ok(edited.updatedAt);
const reset = updateClothingItem(jean.id, { maxUses: "" }, [edited])[0];
assert.strictEqual("maxUses" in reset, false);

// 13. Deleting leaves a mark that stops the cloud from bringing it back
saveClosetState(st.items, []);
setItemPhoto(shoes.id, "data:image/jpeg;base64,AAA");
assert.strictEqual(getItemPhoto(shoes.id), "data:image/jpeg;base64,AAA");
const afterDelete = deleteClothingItem(shoes.id, st.items);
saveClosetState(afterDelete, []);
assert.strictEqual(getItemPhoto(shoes.id), null, "Photo goes with the item");
const payload = closetPayload();
assert.ok(payload.deleted[shoes.id]);
assert.strictEqual(mergeClosetFromCloud({ items: [shoes], log: [], deleted: {} }), false, "Deleted item stays deleted");
assert.strictEqual(loadClosetState().items.some(i => i.id === shoes.id), false);

// 14. Merge: newest version wins, new items and log entries are joined
const a = { id: "x1", name: "Polo", category: "camisa", status: "limpia", updatedAt: "2025-01-01T00:00:00Z" };
const aNew = { ...a, status: "sucia", updatedAt: "2025-01-02T00:00:00Z" };
const b = { id: "x2", name: "Short", category: "short", status: "limpia", updatedAt: "2025-01-01T00:00:00Z" };
const m = mergeCloset(
  { items: [a], log: [{ id: "l1", itemId: "x1", dateKey: "2025-01-01", timestamp: "2025-01-01T10:00:00Z" }], deleted: {} },
  { items: [aNew, b], log: [{ id: "l2", itemId: "x2", dateKey: "2025-01-02", timestamp: "2025-01-02T10:00:00Z" }], deleted: {} }
);
assert.ok(m.changed);
assert.strictEqual(m.items.length, 2);
assert.strictEqual(m.items.find(i => i.id === "x1").status, "sucia");
assert.strictEqual(m.log.length, 2);
const m2 = mergeCloset({ items: [aNew, b], log: m.log, deleted: {} }, { items: [a], log: [], deleted: { x2: "2025-02-01T00:00:00Z" } });
assert.strictEqual(m2.items.length, 1, "A delete from another device is respected");
assert.strictEqual(m2.items[0].status, "sucia", "Older cloud copy does not overwrite");

// 15. Photos merge by most recent
localStorage.clear();
setItemPhoto("p1", "data:image/jpeg;base64,OLD");
assert.ok(mergeClosetPhotosFromCloud({ p1: { data: "data:image/jpeg;base64,NEW", updatedAt: "2999-01-01T00:00:00Z" } }));
assert.strictEqual(getItemPhoto("p1"), "data:image/jpeg;base64,NEW");

// 16. Empty closet without deletes is not uploaded (does not overwrite the cloud copy)
localStorage.clear();
loadClosetState();
assert.strictEqual(closetPayload(), null);

// 17. Deleting all items keeps the closet empty
saveClosetState([], []);
assert.strictEqual(loadClosetState().items.length, 0);

// 18. What Gemini returns is cleaned up
const det = sanitizeDetectedItems({ items: [{ name: "Polo negro", category: "camisa", color: "negro" }, { name: "", category: "x" }, { name: "Cosa", category: "raro", color: "fucsia-neon" }] });
assert.strictEqual(det.length, 2);
assert.deepStrictEqual(det[1], { name: "Cosa", category: "otro", color: "" });

// 19. The first clothing word decides the type
assert.strictEqual(detectCategory("casaca de jean"), "abrigo");
assert.strictEqual(detectCategory("camiseta de fútbol roja"), "deporte");
assert.strictEqual(detectCategory("zapatillas de fútbol"), "zapatos");
assert.strictEqual(detectCategory("chompa azul"), "abrigo");
assert.strictEqual(detectCategory("algo raro"), "otro");

// 20. Photo request: image goes inline, JSON answer is read
let sentBody = null;
const found = await detectClothesInPhoto("data:image/jpeg;base64,QUJD", {
  settings: { apiKey: "test-key-123456" },
  model: "gemini-3.8-flash",
  fetchImpl: async (url, opts) => {
    sentBody = JSON.parse(opts.body);
    return { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: '{"items":[{"name":"Jean azul","category":"pantalon","color":"azul"}]}' }] } }] }) };
  }
});
assert.deepStrictEqual(found, [{ name: "Jean azul", category: "pantalon", color: "azul" }]);
assert.strictEqual(sentBody.contents[0].parts[1].inline_data.data, "QUJD");
await assert.rejects(() => detectClothesInPhoto("data:image/jpeg;base64,QUJD", { settings: {} }), /API key/);

// 21. Undoing a wear puts a basket item back in the basket
const dirtyOne = { id: "d1", name: "Polo", category: "camisa", status: "sucia", usageCount: 2, usesSinceWash: 1 };
const wd = wearClothingItems(["d1"], [dirtyOne], [], "2025-06-01");
const ud = unwearClothingItem("d1", wd.items, wd.log, "2025-06-01");
assert.strictEqual(ud.items[0].status, "sucia");
assert.strictEqual(ud.items[0].usageCount, 2);
assert.strictEqual("statusBeforeWear" in ud.items[0], false);

// 22. Saving the closet asks the sync engine to upload
let syncCalls = 0;
global.window = { dbService: { scheduleSync: () => { syncCalls++; } } };
saveClosetState([], []);
setItemPhoto("z", null);
assert.strictEqual(syncCalls, 2);
delete global.window;

// 23. Work rotation: 2 shirts (2 uses) + 2 pants (3 uses), Mon–Fri → one wash on Thursday night
localStorage.clear();
const wk = addClothingItems([
  { name: "Camisa blanca", category: "camisa", maxUses: 2 },
  { name: "Camisa celeste", category: "camisa", maxUses: 2 },
  { name: "Pantalón negro", category: "pantalon" },
  { name: "Pantalón azul", category: "pantalon" },
  { name: "Polo negro", category: "camisa" }
], []).items.map((i, k) => (k < 4 ? { ...i, work: true } : i));
const plan = planWorkRotation(wk, [], { todayKey: "2026-12-21", config: { days: [1, 2, 3, 4, 5], dryNights: 1 } });
assert.deepStrictEqual(plan.days.map(d => d.dateKey), ["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25"]);
assert.ok(plan.days.every(d => d.outfit.length === 2 && d.short.length === 0));
assert.notStrictEqual(plan.days[0].outfit[0].id, plan.days[1].outfit[0].id, "Shirts alternate");
assert.ok(plan.days.every(d => !d.outfit.some(i => i.name === "Polo negro")), "Only work clothes are planned");
assert.deepStrictEqual(plan.washes.map(w => w.dateKey), ["2026-12-24"]);
assert.deepStrictEqual(plan.washes[0].items.map(i => i.name).sort(), ["Camisa blanca", "Camisa celeste"]);

// 24. With 1 use per shirt it needs two washes; starting Wednesday skips the weekend
const wk1 = wk.map(i => (i.category === "camisa" ? { ...i, maxUses: 1 } : i));
assert.strictEqual(planWorkRotation(wk1, [], { todayKey: "2026-12-21", config: { days: [1, 2, 3, 4, 5], dryNights: 1 } }).washes.length, 2);
const wed = planWorkRotation(wk, [], { todayKey: "2026-12-23", config: { days: [1, 2, 3, 4, 5], dryNights: 1 } });
assert.deepStrictEqual(wed.days.map(d => d.dateKey), ["2026-12-23", "2026-12-24", "2026-12-25", "2026-12-28", "2026-12-29"]);

// 25. Real state counts: a dirty shirt is not planned until it is washed
const dirtyShirt = wk.map((i, k) => (k === 0 ? { ...i, status: "sucia", usesSinceWash: 2 } : i));
const pd = planWorkRotation(dirtyShirt, [], { todayKey: "2026-12-21", config: { days: [1, 2, 3, 4, 5], dryNights: 1 } });
assert.strictEqual(pd.days[0].outfit.find(i => i.category === "camisa").name, "Camisa celeste");
assert.strictEqual(pd.washes[0].dateKey, "2026-12-22", "Celeste covers Mon and Tue; wash Tuesday night");

// 26. What you already wore today is today's outfit
const worn = wearClothingItems([wk[1].id], wk, [], "2026-12-21");
const pw = planWorkRotation(worn.items, worn.log, { todayKey: "2026-12-21", config: { days: [1, 2, 3, 4, 5], dryNights: 1 } });
assert.strictEqual(pw.days[0].outfit.find(i => i.category === "camisa").name, "Camisa celeste");

// 26b. With 2 nights to dry, a wash only takes what is already dirty that night
const plan2 = planWorkRotation(wk, [], { todayKey: "2026-12-21", config: { days: [1, 2, 3, 4, 5], dryNights: 2 } });
assert.deepStrictEqual(plan2.washes.map(x => [x.dateKey, x.items.map(i => i.name)]), [["2026-12-23", ["Camisa blanca"]]]);
assert.ok(plan2.days.every(d => d.short.length === 0));

// 27. Work flag, config and cloud merge
assert.strictEqual(updateClothingItem(wk[4].id, { work: true }, wk).find(i => i.id === wk[4].id).work, true);
assert.strictEqual("work" in updateClothingItem(wk[0].id, { work: false }, wk)[0], false);
saveWorkConfig({ days: [1, 3, 5], dryNights: 2 });
assert.deepStrictEqual(loadWorkConfig().days, [1, 3, 5]);
assert.strictEqual(mergeWorkConfigFromCloud({ days: [2], dryNights: 1, updatedAt: "2000-01-01T00:00:00Z" }), false, "Older cloud config loses");
assert.strictEqual(mergeWorkConfigFromCloud({ days: [2], dryNights: 1, updatedAt: "2999-01-01T00:00:00Z" }), true);
assert.deepStrictEqual(loadWorkConfig().days, [2]);

void LS_CLOSET_LOG_KEY;
console.log("✅ All Closet Store Unit Tests passed successfully!");
