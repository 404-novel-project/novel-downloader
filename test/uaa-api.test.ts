import assert from "node:assert/strict";
import test from "node:test";

import {
  isUaaReadableAccess,
  parseUaaLimitCode,
} from "../src/rules/onePage/uaaApi";

test("parses window.UAA_LIMIT code from page scripts", () => {
  assert.equal(
    parseUaaLimitCode('window.UAA_LIMIT = {"code":0,"msg":""};'),
    0
  );
  assert.equal(
    parseUaaLimitCode("window.UAA_LIMIT = { code: -1001, msg: 'login' };"),
    -1001
  );
  assert.equal(
    parseUaaLimitCode('var x=1; window.UAA_LIMIT={"code":"0"};'),
    0
  );
  assert.equal(parseUaaLimitCode("var x = 1;"), null);
});

test("only guest and registered-member rows are readable", () => {
  assert.equal(isUaaReadableAccess(undefined), true);
  assert.equal(isUaaReadableAccess(null), true);
  assert.equal(isUaaReadableAccess(""), true);
  assert.equal(isUaaReadableAccess("游客"), true);
  assert.equal(isUaaReadableAccess(" 注册会员 "), true);
  assert.equal(isUaaReadableAccess("VIP"), false);
  assert.equal(isUaaReadableAccess("付费"), false);
  assert.equal(isUaaReadableAccess("订阅"), false);
});
