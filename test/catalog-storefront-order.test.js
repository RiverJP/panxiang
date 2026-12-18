import test from "node:test";
import assert from "node:assert/strict";
import { catalogPackageSize, sortStorefrontCatalog } from "../src/catalog-display.js";

test("reads airtime nominal values from supplier names, admin names and SKUs", () => {
  assert.deepEqual(catalogPackageSize({ category: "airtime", supplierName: "Telkomsel 20.000" }), { size: 20000, days: 0 });
  assert.deepEqual(catalogPackageSize({ category: "airtime", supplierName: "Xl 100.000", name: "Xl 100k话费" }), { size: 100000, days: 0 });
  assert.deepEqual(catalogPackageSize({ category: "airtime", supplierName: "TK5K", name: "Telkomsel 5k话费" }), { size: 5000, days: 0 });
});

test("reads data volume and validity, preferring the supplier name", () => {
  assert.deepEqual(catalogPackageSize({ category: "data", supplierName: "Indosat 10 GB 30 Hari", name: "Indosat 流量 2GB 30天" }), { size: 10, days: 30 });
  assert.deepEqual(catalogPackageSize({ category: "data", supplierName: "Tri Data 20 GB / 30 Hari" }), { size: 20, days: 30 });
  assert.deepEqual(catalogPackageSize({ category: "data", name: "Telkomsel流量 3GB 7天" }), { size: 3, days: 7 });
  assert.deepEqual(catalogPackageSize({ category: "data", name: "Paket 500 MB 1 Hari" }), { size: 500 / 1024, days: 1 });
  assert.equal(catalogPackageSize({ category: "data", name: "Unknown" }), null);
});

const item = (sku, operator, category, sortOrder, supplierName) => ({ id: sku, operator, category, sortOrder, packageSize: catalogPackageSize({ category, supplierName }) });

test("largest package first inside each operator and category, admin group order kept", () => {
  const sorted = sortStorefrontCatalog([
    item("X100", "XL", "airtime", 28, "Xl 100.000"),
    item("X5", "XL", "airtime", 29, "Xl 5.000"),
    item("X50", "XL", "airtime", 30, "Xl 50.000"),
    item("XL10", "XL", "data", 31, "XL Data 10 GB 30 Hari"),
    item("XL30", "XL", "data", 32, "XL Data 30 GB 30 Hari"),
    item("TK5K", "Telkomsel", "airtime", 2, "Telkomsel 5.000"),
    item("TK20K", "Telkomsel", "airtime", 3, "Telkomsel 20.000"),
    item("TK2G3D", "Telkomsel", "data", 9, "Telkomsel Data 2 GB 3 Hari"),
    item("TK2G7D", "Telkomsel", "data", 8, "Telkomsel Data 2 GB 7 Hari"),
    item("TK10G", "Telkomsel", "data", 5, "Telkomsel Data 10 GB 30 Hari")
  ]);
  assert.deepEqual(sorted.map((product) => product.id), ["TK20K", "TK5K", "TK10G", "TK2G7D", "TK2G3D", "X100", "X50", "X5", "XL30", "XL10"]);
});

test("products without a readable size follow the sized ones in admin order", () => {
  const sorted = sortStorefrontCatalog([
    { id: "B", operator: "Tri", category: "data", sortOrder: 2, packageSize: null },
    { id: "A", operator: "Tri", category: "data", sortOrder: 1, packageSize: null },
    { id: "BIG", operator: "Tri", category: "data", sortOrder: 3, packageSize: { size: 50, days: 30 } }
  ]);
  assert.deepEqual(sorted.map((product) => product.id), ["BIG", "A", "B"]);
});
