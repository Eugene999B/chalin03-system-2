export function christmasSeason(date=new Date()){
 const parts=new Intl.DateTimeFormat("en-GB",{timeZone:"Africa/Accra",month:"numeric",day:"numeric"}).formatToParts(date);
 const month=Number(parts.find(p=>p.type==="month")?.value),day=Number(parts.find(p=>p.type==="day")?.value);
 return month===12||(month===1&&day<=6);
}
