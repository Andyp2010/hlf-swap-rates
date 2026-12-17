/* node --test tests/construction-analytics.test.cjs
 * Needs playwright and Chromium. All network requests are intercepted.
 */
const {test, before, after} = require("node:test");
const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const path = require("node:path");
const {chromium} = require("playwright");
const root = path.resolve(__dirname,"..");
const widget = readFileSync(path.join(root,"widgets/construction-loan/index.html"),"utf8");
const bridge = readFileSync(path.join(root,"webflow/google-consent-and-construction-bridge.js"),"utf8");
const embed = readFileSync(path.join(root,"webflow/construction-calculator-embed.html"),"utf8");
const HLF = "https://www.homeloanfactory.co.nz";
const SWAP = "https://swap-data.homeloanfactory.co.nz";
const PAGE = HLF + "/tools/new-build-construction-loan-calculator";
const WIDGET = SWAP + "/widgets/construction-loan/";
const BUILDER = "https://builder.example";
let browser;
before(async () => {browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH || chromium.executablePath(), headless:true,args:["--no-sandbox"]});});
after(async () => {await browser?.close();});
const markup = "<!doctype html><html><head></head><body>"+embed+"<script>"+bridge+"</script></body></html>";
const wait = (page) => page.waitForTimeout(100);
async function fixture(t,{url=PAGE,gpc=false,childGpc=false,answers=[],builderHash=""}={}){
  const context = await browser.newContext();
  t.after(()=>context.close());
  const requests = []; let tagLoads=0;
  await context.addInitScript(({gpc,childGpc,SWAP}) => {
    if(gpc || (childGpc && location.origin===SWAP)) Object.defineProperty(navigator,"globalPrivacyControl",{get:()=>true});
  },{gpc,childGpc,SWAP});
  await context.route("**/*",async route=>{
    const request=route.request(), u=new URL(request.url());
    if(u.origin===HLF) return route.fulfill({contentType:"text/html",body:markup});
    if(u.origin===SWAP && u.pathname==="/widgets/construction-loan/") return route.fulfill({contentType:"text/html",body:widget});
    if(u.origin===BUILDER) return route.fulfill({contentType:"text/html",body:'<iframe id="builder" src="'+WIDGET+'?via=builder'+builderHash+'" referrerpolicy="origin"></iframe>'});
    if(u.hostname==="www.googletagmanager.com"){tagLoads++;return route.fulfill({contentType:"application/javascript",body:"/* GA test double: never sends network */"});}
    if(u.hostname==="hlf-construction.andy-45e.workers.dev"){
      const headers={"access-control-allow-origin":SWAP,"access-control-allow-methods":"GET, POST, OPTIONS","access-control-allow-headers":"content-type"};
      if(request.method()==="OPTIONS")return route.fulfill({status:204,headers});
      if(request.method()==="POST"){
        requests.push(request.postDataJSON());
        const answer=answers.shift() || {status:202,body:'{"ok":true}'};
        if(answer.delay)await new Promise(r=>setTimeout(r,answer.delay));
        return route.fulfill({status:answer.status,headers,contentType:answer.type||"application/json",body:answer.body});
      }
      return route.fulfill({status:200,headers,contentType:"application/json",body:JSON.stringify({advisers:[{name:"Andy"}],publishedAt:new Date().toISOString()})});
    }
    return route.fulfill({status:404,body:"blocked by regression test"});
  });
  const page=await context.newPage();
  const errors=[]; page.on("pageerror",e=>errors.push(e.message));
  await page.goto(url);
  if (url !== WIDGET) {
    await page.locator("iframe").first().scrollIntoViewIfNeeded();
    await page.frameLocator("iframe").first().locator("#hlfBuild[data-ready=yes]").waitFor();
  }
  const child=page.frames().find(f=>f.url().startsWith(WIDGET));
  assert.ok(child,"widget frame available");
  await child.locator("#hlfBuild[data-ready=yes]").waitFor();
  await wait(page);
  assert.deepEqual(errors,[],"no browser script errors during load");
  const ga=()=>page.evaluate(()=>Array.from(window.dataLayer||[],a=>Array.from(a)));
  const buildEvents=async()=> (await ga()).filter(a=>a[0]==="event"&&a[1].startsWith("hlf_build_"));
  const allow=async()=>{await page.getByRole("button",{name:"Allow analytics"}).click();await wait(page);};
  async function openForm(){
    await child.locator('[data-act="ask"]:visible').first().click();
    await child.locator("#nbPerson").fill("Synthetic Test");
    await child.locator("#nbEmail").fill("synthetic@example.invalid");
    await child.locator("#nbPhone").fill("0211234567");
    await child.locator("#nbQuery").fill("FAKE_PRIVATE_NOTE");
    await child.locator("#nbAgree").check();
  }
  async function submit(){await child.locator("#nbSubmit").click();await child.locator("#nbReply:not([hidden])").waitFor();await wait(page);}
  return {page,child,requests,ga,buildEvents,allow,openForm,submit,errors,tagLoads:()=>tagLoads};
}
test("no analytics before consent; contact consent still sends a callback",async t=>{
  const x=await fixture(t);
  await x.openForm();await x.submit();
  assert.equal(x.requests.length,1);assert.equal(x.requests[0].source,"Calculator");
  assert.equal(x.requests[0].builderPage,"");assert.equal(x.requests[0].includePlan,false);
  assert.equal(x.tagLoads(),0);assert.deepEqual(await x.buildEvents(),[]);
});
test("consented www iframe sends one enquiry and one acknowledged conversion; no private payload",async t=>{
  const x=await fixture(t);
  await x.allow();await x.openForm();await x.submit();
  const events=await x.buildEvents();
  assert.deepEqual(events.map(e=>e[1]),["hlf_build_enquiry_opened","hlf_build_request_received"]);
  assert.equal(events[1][2].context,"Calculator");
  assert.deepEqual(Object.keys(events[1][2]).sort(),["context","page_location","page_referrer","send_to"].sort());
  assert.ok(!JSON.stringify(await x.ga()).includes("FAKE_PRIVATE_NOTE"));
  assert.ok(!JSON.stringify(await x.ga()).includes(x.requests[0].requestId));
  assert.ok(!JSON.stringify(await x.ga()).includes("synthetic@example.invalid"));
  assert.equal(x.tagLoads(),1);
});
test("builder fallback on www remains Builder; raw routing URL never reaches GA",async t=>{
  const x=await fixture(t,{url:PAGE+"?via=builder&utm_source=builder_widget#builder="+encodeURIComponent(BUILDER+"/private-project?secret=1")});
  await x.allow();await x.openForm();await x.submit();
  assert.equal(x.requests[0].source,"Builder");
  assert.equal(x.requests[0].builderPage,BUILDER+"/private-project");
  assert.equal((await x.buildEvents()).at(-1)[2].context,"Builder");
  assert.ok(!JSON.stringify(await x.ga()).includes("private-project"));
  assert.ok(!JSON.stringify(await x.ga()).includes("secret"));
});
test("external builder iframe never sends Google analytics; direct builder leads still attributed",async t=>{
  const x=await fixture(t,{url:BUILDER+"/project"});
  await x.openForm();await x.submit();
  assert.equal(x.requests[0].source,"Builder");assert.equal(x.requests[0].builderPage,BUILDER+"/");
  assert.equal(x.tagLoads(),0);assert.deepEqual(await x.buildEvents(),[]);
});
test("GPC vetoes saved opt-in",async t=>{
  const x=await fixture(t,{gpc:true});
  await x.page.evaluate(()=>localStorage.setItem("hlf_analytics_choice_v1","allow"));
  await x.page.reload();await x.page.waitForTimeout(150);
  // Use a fresh locator after reload.
  await x.page.getByRole("button",{name:"Analytics preferences"}).click();
  assert.equal(await x.page.getByRole("button",{name:"Allow analytics"}).isDisabled(),true);
  assert.equal(x.tagLoads(),0);assert.deepEqual(await x.buildEvents(),[]);
});
test("GPC inside the iframe independently blocks events",async t=>{
  const x=await fixture(t,{childGpc:true});
  await x.allow();await x.openForm();await x.submit();
  assert.equal(x.requests.length,1);assert.deepEqual(await x.buildEvents(),[]);
});
test("HTTP error, empty success, and unrelated 200 do not produce a conversion; retry ID stays stable",async t=>{
  const x=await fixture(t,{answers:[{status:502,body:'{"ok":false}'},{status:202,body:'{"ok":true}'}]});
  await x.allow();await x.openForm();await x.submit();
  assert.equal((await x.buildEvents()).filter(e=>e[1]==="hlf_build_request_received").length,0);
  await x.submit();
  assert.equal(x.requests[0].requestId,x.requests[1].requestId);
  assert.equal((await x.buildEvents()).filter(e=>e[1]==="hlf_build_request_received").length,1);
  for(const answer of [{status:202,body:""},{status:200,body:'{"ok":true}'},{status:202,body:'{"ok":false}'},{status:202,body:'{"ok":true,"accepted":false}'},{status:202,body:'{"ok":true,"duplicate":true}'}]){
    await t.test(JSON.stringify(answer),async st=>{
      const y=await fixture(st,{answers:[answer]});
      await y.allow();await y.openForm();await y.submit();
      assert.equal((await y.buildEvents()).filter(e=>e[1]==="hlf_build_request_received").length,0);
    });
  }
});
test("reject wrong origin, wrong frame, unknown events, extra fields; dedupe token locally",async t=>{
  const x=await fixture(t);await x.allow();
  const token="89a8e40a-7ad6-4b9d-8bb7-1fc9072a47c1";
  const payload={kind:"hlf-build-analytics-v1",event:"request_received",conversionToken:token};
  await x.page.evaluate(({payload,SWAP})=>{
    const f=document.getElementById("hlf-construction-widget");
    window.dispatchEvent(new MessageEvent("message",{origin:SWAP,source:window,data:payload}));
    window.dispatchEvent(new MessageEvent("message",{origin:"https://evil.example",source:f.contentWindow,data:payload}));
  },{payload,SWAP});
  await x.child.evaluate(({payload,HLF})=>{
    for(const data of [{...payload,contact:"private"},{kind:payload.kind,event:"unrecognised"}]) parent.postMessage(data,HLF);
  },{payload,HLF});
  await wait(x.page);
  assert.deepEqual(await x.buildEvents(),[]);
  await x.child.evaluate(({payload,HLF})=>{
    parent.postMessage(payload,HLF);
    parent.postMessage(payload,HLF);
  },{payload,HLF});
  await wait(x.page);
  assert.equal((await x.buildEvents()).length,1);
  assert.ok(!JSON.stringify(await x.ga()).includes(token));
});
test("revocation stops child and parent events, including replay; no second tag injection",async t=>{
  const x=await fixture(t);await x.allow();
  await x.page.getByRole("button",{name:"Analytics preferences"}).click();
  await x.page.getByRole("button",{name:"Keep analytics off"}).click();await wait(x.page);
  await x.openForm();await x.submit();
  assert.equal(x.requests.length,1);assert.deepEqual(await x.buildEvents(),[]);
  assert.equal(await x.page.evaluate(()=>window["ga-disable-G-B06SBXB3B9"]),true);
  assert.equal(x.tagLoads(),1);
});

test("external frame cannot override its own referral using a different builder hash", async t=>{
  const x=await fixture(t,{url:BUILDER+"/project",builderHash:"#builder="+encodeURIComponent("https://other.example/project")});
  await x.openForm(); await x.submit();
  assert.equal(x.requests[0].builderPage,BUILDER+"/");
  assert.equal(x.tagLoads(),0);
});
test("restored page stops measurement after the stored permission has changed",async t=>{
  const x=await fixture(t); await x.allow();
  await x.page.evaluate(()=>{
    localStorage.setItem("hlf_analytics_choice_v1","deny");
    window.dispatchEvent(new PageTransitionEvent("pageshow",{persisted:true}));
  });
  await x.openForm(); await x.submit();
  assert.equal(x.requests.length,1);
  assert.deepEqual(await x.buildEvents(),[]);
  assert.equal(await x.page.evaluate(()=>window["ga-disable-G-B06SBXB3B9"]),true);
  assert.equal((await x.ga()).at(-1)[2].analytics_storage,"denied");
});
