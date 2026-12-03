"use strict";
// GhanaPost GPS digital address, not live location or a proof of residency.
function normalizeGpsAddress(value) {
 if (value == null || String(value).trim() === "") return null;
 if (typeof value !== "string" || value.length > 80) throw Object.assign(new Error("Enter a valid GhanaPost GPS address, for example GA-123-4567."),{statusCode:400,code:"INVALID_GPS_ADDRESS"});
 const normalized=value.trim().toUpperCase().replace(/\s+/g,"").replace(/[–—]/g,"-");
 const match=/^([A-Z][A-Z0-9]{1,2})-?(\d{3,4})-?(\d{4})$/.exec(normalized);
 if (!match) throw Object.assign(new Error("Enter a valid GhanaPost GPS address, for example GA-123-4567."),{statusCode:400,code:"INVALID_GPS_ADDRESS"});
 return match.slice(1).join("-");
}
module.exports={normalizeGpsAddress};
