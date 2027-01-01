function hasControl(text) {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 32 || code === 127) {
      return true;
    }
  }
  return false;
}
/** 元ページの許可とHTTP境界だけを担当する。OIDC検証・セッション生成は標準RPへ委ねる。 */
function parseQuery(text, limit) {
  if (typeof text !== "string" || text.length > limit) {
    throw new Error("Invalid query");
  }
  const result = Object.create(null);
  if (text === "") {
    return result;
  }
  const parts = text.split("&");
  if (parts.length > 32) {
    throw new Error("Too many parameters");
  }
  for (let i = 0; i < parts.length; i++) {
    const position = parts[i].indexOf("=");
    if (position < 1) {
      throw new Error("Invalid parameter");
    }
    const name = decodeURIComponent(
      parts[i].slice(0, position).replace(/\+/g, " "),
    );
    const value = decodeURIComponent(
      parts[i].slice(position + 1).replace(/\+/g, " "),
    );
    if (
      Object.prototype.hasOwnProperty.call(result, name) ||
      hasControl(name + value)
    ) {
      throw new Error("Invalid parameter");
    }
    result[name] = value;
  }
  return result;
}
function ownedCookie(name) {
  return /^__Host-bansho_rp(?:_[0-9]+|_[A-Za-z0-9_-]{8}_csrf)?$/.test(name);
}
/** 同名Cookieによる曖昧さを拒否し、RP用とアプリ用を分離する。 */
function filterCookies(text, rp) {
  if (!text) {
    return "";
  }
  if (typeof text !== "string" || text.length > 32768) {
    return "";
  }
  const fields = text.split(";"),
    result = [],
    seen = Object.create(null);
  for (let i = 0; i < fields.length; i++) {
    const field = fields[i].trim(),
      split = field.indexOf("=");
    if (split < 1) {
      return "";
    }
    const name = field.slice(0, split),
      value = field.slice(split + 1);
    if (
      !/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name) ||
      /[^\x21-\x3a\x3c-\x7e]/.test(value) ||
      seen[name]
    ) {
      return "";
    }
    seen[name] = true;
    if (rp ? ownedCookie(name) : name.indexOf("__Host-bansho_") !== 0) {
      result.push(field);
    }
  }
  return result.join("; ");
}

export default { parseQuery, filterCookies, ownedCookie };
