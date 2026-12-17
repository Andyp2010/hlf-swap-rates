/* Dependency-free VM contract tests. Executes actual proposed source, not copies. */
const {test} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const {webcrypto} = require("node:crypto");
const root=path.resolve(__dirname,"..");
const html=fs.readFileSync(path.join(root,"widgets/construction-loan/index.html"),"utf8");
const bridge=fs.readFileSync(path.join(root,"webflow/google-consent-and-construction-bridge.js"),"utf8");
const HLF="https://www.homeloanfactory.co.nz", WIDGET="https://swap-data.homeloanfactory.co.nz";
const PAGE=HLF+"/tools/new-build-construction-loan-calculator";
const FE=WIDGET+"/widgets/construction-loan/";
const CONV={kind:"hlf-build-analytics-v1",event:"request_received",conversionToken:"89a8e40a-7ad6-4b9d-8bb7-1fc9072a47c1"};
const clean=x=>JSON.parse(JSON.stringify(x));
function node(tag){
  return {tagName:tag.toUpperCase(),style:{cssText:""},children:[],hidden:false,disabled:false,
    handlers:{},append(...xs){this.children.push(...xs);},appendChild(x){this.children.push(x);},
    setAttribute(k,v){this[k]=v;},addEventListener(k,f){this.handlers[k]=f;},click(){this.handlers.click?.();},focus(){}};
}
function parent({url=PAGE,gpc=false,stored=null,frameUrl=FE,omitFrame=false,topLevel=true,existingTag=false,referrer=""}={}){
  const handlers={}, sent=[], storage=new Map(), nav={globalPrivacyControl:gpc};
  if(stored)storage.set("hlf_analytics_choice_v1",stored);
  const w={addEventListener(k,f){(handlers[k]??=[]).push(f);}};
  w.top=topLevel?w:{};w.window=w;
  const f=node("iframe");f.src=frameUrl;f.contentWindow={postMessage:(d,o)=>sent.push([clean(d),o])};
  const doc={referrer,readyState:"complete",head:node("head"),body:node("body"),
    createElement:node,querySelector:()=>existingTag?{}:null,getElementById:id=>!omitFrame&&id==="hlf-construction-widget"?f:null};
  const context={window:w,document:doc,location:new URL(url),navigator:nav,
    localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)},URL,URLSearchParams};
  vm.runInNewContext(bridge,context);
  const dispatch=(name,data)=>{for(const fn of handlers[name]||[])fn(data);};
  const recv=(data,origin=WIDGET,source=f.contentWindow)=>dispatch("message",{origin,source,data});
  const clicks=()=>doc.body.children[0].children[2].children;
  const eventList=()=>clean(Array.from(w.dataLayer||[],a=>Array.from(a))).filter(a=>a[0]==="event"&&a[1].startsWith("hlf_build_"));
  return {w,doc,nav,f,sent,storage,recv,dispatch,clicks,eventList,context};
}
function child({url=FE,ref=HLF+"/",gpc=false,demo=false,snapshot=false,top=false,via=false}={}){
  const handlers={},calls=[],p={postMessage:(d,o)=>calls.push([clean(d),o])};
  const w={parent:p,addEventListener:(k,f)=>handlers[k]=f};if(top)w.parent=w;
  const context={window:w,navigator:{globalPrivacyControl:gpc},location:new URL(url),document:{referrer:ref},
    Pe:HLF,Fe:FE,Ie:demo,le:snapshot,Qe:via,tt:"",Ye:"Calculator",nt:()=>{},crypto:webcrypto,URL,URLSearchParams};
  const sourceFn=html.slice(html.indexOf("function Xe("),html.indexOf('t("Scene").addEventListener'));
  const builderFn=html.slice(html.indexOf("function builderSource("),html.indexOf("let et=initialBuilderPage()"));
  const analytics=html.slice(html.indexOf("/* HLF construction analytics v1"),html.indexOf("function $e()"));
  vm.createContext(context);vm.runInContext(sourceFn+builderFn+analytics,context);
  return {calls,context,grant:(granted=true,origin=HLF,source=w.parent)=>handlers.message({origin,source,data:{kind:"hlf-build-consent-v1",granted}}),
    emit:(event,id)=>context.ze(event,id)};
}
test("widget default denied; wrong origin/source cannot grant consent",()=>{
  const c=child();c.emit("started");c.grant(true,"https://evil.example");c.emit("started");
  c.grant(true,HLF,{});c.emit("started");assert.deepEqual(c.calls,[]);
});
test("widget grants on exact parent, emits only fixed event and targets www",()=>{
  const c=child();c.grant();c.emit("started");c.emit("not_allowed");c.emit("request_received","secret-lead-id");c.emit("request_received","secret-lead-id");
  assert.equal(c.calls.length,2);assert.deepEqual(c.calls[0],[{kind:"hlf-build-analytics-v1",event:"started"},HLF]);
  assert.match(c.calls[1][0].conversionToken,/^[a-f0-9-]{36}$/);assert.ok(!JSON.stringify(c.calls).includes("secret-lead-id"));
  c.grant(false);c.emit("started");assert.equal(c.calls.length,2);
});
test("widget independent GPC, snapshot, demo, standalone and wrong widget origin exclusions",()=>{
  for(const o of [{gpc:true},{demo:true},{snapshot:true},{top:true},{url:"https://evil.example/widgets/construction-loan/"}]){
    const c=child(o);c.grant();c.emit("started");assert.deepEqual(c.calls,[],JSON.stringify(o));
  }
});
test("widget context distinguishes owned URLs, external builder and explicit builder fallback",()=>{
  for(const [ref,url,expected] of [
    [HLF+"/",FE,"Calculator"],["",FE,"Calculator"],["https://builder.example/",FE,"Builder"],
    [HLF+"/",FE+"?via=builder","Builder"],["https://hlf.co.nz/",FE,"Calculator"]
  ]) assert.equal(child({ref,url}).context.buildContext(),expected);
  const c=child();assert.equal(c.context.builderSource(HLF+"/private"),"");
  assert.equal(c.context.builderSource("https://builder.example/path?email=x#secret"),"https://builder.example/path");
});
test("parent gate denies by default; no Google load / commands, even with valid frame",()=>{
  const p=parent();p.recv(CONV);assert.equal(p.doc.head.children.length,0);assert.equal(p.w.dataLayer,undefined);
  assert.deepEqual(p.sent.at(-1),[{kind:"hlf-build-consent-v1",granted:false},WIDGET]);
});
test("parent explicit opt in, fixed payload and conversion replay dedupe",()=>{
  const p=parent();p.clicks()[0].click();
  assert.equal(p.doc.head.children.length,1);assert.equal(p.w["ga-disable-G-B06SBXB3B9"],false);
  p.recv(CONV);p.recv(CONV);p.recv({...CONV,conversionToken:CONV.conversionToken.toUpperCase()});p.recv({kind:CONV.kind,event:"started"});
  assert.equal(p.eventList().length,2);
  assert.deepEqual(p.eventList()[0],["event","hlf_build_request_received",{send_to:"G-B06SBXB3B9",context:"Calculator",page_location:PAGE,page_referrer:""}]);
  assert.ok(!JSON.stringify(p.w.dataLayer).includes(CONV.conversionToken));
});
test("wrong origin, same-origin wrong frame, malformed token, extra private fields and unknown events rejected",()=>{
  const p=parent({stored:"allow"});
  p.recv(CONV,"https://swap-data.homeloanfactory.co.nz.evil.example");p.recv(CONV,WIDGET,{});
  p.recv({...CONV,conversionToken:"email@example.invalid"});p.recv({...CONV,plan:"private"});
  p.recv({kind:CONV.kind,event:"unknown"});p.recv({kind:CONV.kind,event:"started",builderPage:"private"});
  assert.deepEqual(p.eventList(),[]);
});
test("wrong iframe path, missing iframe, unrelated page or preview origin, nested parent and saved plan excluded",()=>{
  for(const options of [{frameUrl:WIDGET+"/other/"},{omitFrame:true},{url:HLF+"/other-page"},
    {url:"https://r3-hlf.webflow.io/tools/new-build-construction-loan-calculator"},{topLevel:false},
    {url:PAGE+"#build7=abc"},{frameUrl:FE+"#build7=abc"}]){
    const p=parent({...options,stored:"allow"});p.recv(CONV);assert.deepEqual(p.eventList(),[],JSON.stringify(options));
  }
});
test("builder attribution derived from known www query and never raw routing",()=>{
  const p=parent({stored:"allow",url:PAGE+"?via=builder&adviser=PrivateName#builder=private"});
  p.recv(CONV);assert.equal(p.eventList()[0][2].context,"Builder");
  const all=JSON.stringify(p.w.dataLayer);assert.ok(!all.includes("PrivateName")&&!all.includes("#builder")&&!all.includes("private"));
});
test("GPC overrides persisted allow; denied/withdrawn does not replay; one tag installation",()=>{
  const blocked=parent({gpc:true,stored:"allow"});blocked.recv(CONV);
  assert.equal(blocked.doc.head.children.length,0);assert.equal(blocked.clicks()[0].disabled,true);
  const p=parent({stored:"allow"});p.clicks()[1].click();p.recv(CONV);assert.equal(p.eventList().length,0);
  assert.equal(p.w["ga-disable-G-B06SBXB3B9"],true);
  p.clicks()[0].click();p.recv(CONV);assert.equal(p.eventList().length,1);
  assert.equal(p.doc.head.children.length,1);
  p.nav.globalPrivacyControl=true;p.dispatch("focus");p.recv({...CONV,event:"started",conversionToken:undefined});
  assert.equal(p.w["ga-disable-G-B06SBXB3B9"],true);assert.equal(p.eventList().length,1);
});
test("actual acknowledgement branch: deployed 202 JSON success only, failures and duplicates excluded",async()=>{
  const start=html.indexOf("const n=await e.text(),responseStatus=e.status;");
  const end=html.indexOf('t("LeadForm").hidden=!0',start);
  assert.ok(start>=0&&end>start);
  const fn=vm.runInNewContext("(async e=>{"+html.slice(start,end)+"return confirmedAnalyticsReceipt;})");
  const make=(status,body)=>({status,text:async()=>body});
  assert.equal(await fn(make(202,'{"ok":true}')),true);
  assert.equal(await fn(make(202,'{"ok":true,"accepted":true}')),true);
  assert.equal(await fn(make(200,'{"ok":true}')),false);
  assert.equal(await fn(make(202,"")),false);
  assert.equal(await fn(make(202,'{"ok":true,"duplicate":true}')),false);
  await assert.rejects(fn(make(202,'{"ok":false}')));
  await assert.rejects(fn(make(202,'{"ok":true,"accepted":false}')));
  await assert.rejects(fn(make(202,"not json")));
});
test("actual submit handler connects request ID only after successful acknowledgement; no direct gtag",()=>{
  assert.ok(html.includes('pt=mt="",confirmedAnalyticsReceipt&&ze("request_received",a.requestId)'));
  assert.ok(html.includes('if(!e.ok||e.headers.get("content-type")?.includes("text/html"))throw Error()'));
  assert.ok(!html.includes('window.gtag("event","hlf_build_'));
});

test("competing tag causes fail-closed behavior, no second GA script",()=>{
  const p=parent({stored:"allow",existingTag:true});
  p.recv(CONV);assert.equal(p.doc.head.children.length,0);
  assert.equal(p.clicks()[0].disabled,true);assert.deepEqual(p.eventList(),[]);
});
test("actual embed source only forwards known routing fields and safe snapshot fragment",()=>{
  const embed=fs.readFileSync(path.join(root,"webflow/construction-calculator-embed.html"),"utf8");
  const script=embed.match(/<script>([\s\S]*?)<\/script>/)[1];
  function embedSrc(url){
    const f={};
    vm.runInNewContext(script,{document:{getElementById:()=>f},location:new URL(url),URL,URLSearchParams});
    return new URL(f.src);
  }
  const u=embedSrc(PAGE+"?via=builder&adviser=Andy&private=NO#builder="+encodeURIComponent("https://builder.example/path?q=NO#secret"));
  assert.equal(u.origin,WIDGET);assert.equal(u.searchParams.get("via"),"builder");assert.equal(u.searchParams.get("adviser"),"Andy");
  assert.equal(u.searchParams.has("private"),false);
  assert.equal(new URLSearchParams(u.hash.slice(1)).get("builder"),"https://builder.example/path");
  assert.equal(embedSrc(PAGE+"#build7=abc").hash,"#build7=abc");
  assert.equal(embedSrc(PAGE+"?via=builder#builder="+encodeURIComponent("javascript:alert(1)")).hash,"");
});

test("restoring or focusing a suspended page honours a withdrawal even if storage events were missed",()=>{
  for (const name of ["pageshow","focus"]) {
    const p=parent({stored:"allow"});
    p.storage.set("hlf_analytics_choice_v1","deny");
    p.dispatch(name,{persisted:true});
    p.recv(CONV);
    assert.deepEqual(p.eventList(),[]);
    assert.equal(p.w["ga-disable-G-B06SBXB3B9"],true);
    assert.equal(p.sent.at(-1)[0].granted,false);
    assert.deepEqual(Array.from(p.w.dataLayer.at(-1)).slice(0,2),["consent","update"]);
    assert.equal(p.w.dataLayer.at(-1)[2].analytics_storage,"denied");
  }
});
test("withdrawal or deleted preference wins before the storage event arrives",()=>{
  const p=parent({stored:"allow"});
  p.storage.clear();
  p.recv(CONV);
  assert.deepEqual(p.eventList(),[]);
  assert.equal(p.sent.at(-1)[0].granted,false);
  assert.equal(p.w["ga-disable-G-B06SBXB3B9"],true);
});
test("inaccessible storage fails closed for both grant and withdrawal",()=>{
  for (const stored of ["allow","deny"]) {
    const p=parent({stored});
    p.context.localStorage.setItem=()=>{ throw new Error("blocked"); };
    p.clicks()[stored==="allow"?1:0].click();
    p.dispatch("focus"); p.recv(CONV);
    assert.deepEqual(p.eventList(),[]);
    assert.equal(p.w["ga-disable-G-B06SBXB3B9"],true);
    assert.equal(p.sent.at(-1)[0].granted,false);
  }
});
test("a builder iframe cannot substitute a different source through its fragment",()=>{
  const via=true;
  const other="https://other.example/project";
  const url=FE+"?via=builder#builder="+encodeURIComponent(other);
  const ref="https://real.example/project?token=secret";
  assert.equal(child({url,ref,via}).context.initialBuilderPage(),"https://real.example/project");
  assert.equal(child({url,ref:"",via}).context.initialBuilderPage(),"");
  assert.equal(child({url,ref:HLF+".evil.example/",via}).context.initialBuilderPage(),HLF+".evil.example/");
  assert.equal(child({url,ref:HLF+"/",via}).context.initialBuilderPage(),other);
  assert.equal(child({url,ref:"",via,top:true}).context.initialBuilderPage(),other);
  assert.equal(child({url,ref:HLF+"/",via:false}).context.initialBuilderPage(),"");
});
test("subsequent HLF page does not forward the calculator's routing query",()=>{
  const p=parent({url:HLF+"/contact",stored:"allow",referrer:PAGE+"?adviser=PrivateName&via=builder"});
  const config=p.w.dataLayer.find(entry=>entry[0]==="config")[2];
  assert.equal(config.page_referrer,PAGE);
  assert.ok(!JSON.stringify(p.w.dataLayer).includes("PrivateName"));
});
test("widget and parent exchange a single acknowledged conversion and drop events after withdrawal",()=>{
  const p=parent();
  const c=child();
  p.f.contentWindow.postMessage=(data,origin)=>{
    assert.equal(origin,WIDGET);
    c.grant(data.granted);
  };
  c.context.window.parent.postMessage=(data,origin)=>{
    assert.equal(origin,HLF);
    p.recv(data);
    p.recv(data);
  };
  c.emit("request_received","before-grant");
  p.clicks()[0].click();
  c.emit("request_received","same-receipt"); c.emit("request_received","same-receipt");
  p.clicks()[1].click();
  c.emit("request_received","after-revoke");
  assert.deepEqual(p.eventList().map(event=>event[1]),["hlf_build_request_received"]);
  assert.ok(!JSON.stringify(p.w.dataLayer).includes("same-receipt"));
});
