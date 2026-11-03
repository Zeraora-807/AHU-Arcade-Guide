const { migrateLegacyJson, storageStatus } = require("../src/storage");

const result = migrateLegacyJson();
console.log(JSON.stringify(result, null, 2));
console.log(JSON.stringify(storageStatus(), null, 2));
