// Make Clayworks logins for the Worker's USERS secret.
//   node scripts/mkusers.mjs                → fresh rachel + grace + a new SESSION_SECRET (replaces everyone's password)
//   node scripts/mkusers.mjs review 0.5     → one new user with a $0.50/week cap ("none" = no cap); prints the entry to
//                                             merge into the current USERS JSON (private/), so nobody else's password changes
import { randomBytes, pbkdf2Sync } from "node:crypto";
const words="kiln glaze slip wedge bisque cone stain shino celadon tenmoku raku porcelain trim leather greenware crawl".split(" ");
const pw=()=>[0,1,2].map(()=>words[randomBytes(1)[0]%words.length]).join("-")+"-"+(10+randomBytes(1)[0]%90);
const make=(u,cap)=>{const p=pw(),salt=randomBytes(16).toString("hex");
 return [{salt,hash:pbkdf2Sync(p,Buffer.from(salt,"hex"),100000,32,"sha256").toString("hex"),cap},p]};
const [name,capArg]=process.argv.slice(2);
if(name){
 const cap=capArg===undefined||capArg==="none"?null:Number(capArg);
 if(cap!==null&&!(cap>=0))throw new Error("cap must be a number of dollars or 'none'");
 const [entry,p]=make(name,cap);
 console.log(JSON.stringify({add_to_USERS:{[name]:entry},password:p},null,1));
}else{
 const users={},creds={};
 for(const [u,cap] of [["rachel",null],["grace",3]]){const [e,p]=make(u,cap);users[u]=e;creds[u]=p}
 console.log(JSON.stringify({USERS:JSON.stringify(users),SESSION_SECRET:randomBytes(32).toString("hex"),creds},null,1));
}
