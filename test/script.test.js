const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const source = fs.readFileSync(path.join(__dirname, "../script.uc.js"), "utf8");

test("Sine manifest loads the generated entry point in browser windows", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, "../theme.json"), "utf8"));
  assert.equal(manifest.id, "zen-page-skip");
  assert.deepEqual(manifest.scripts?.["script.uc.js"]?.include, ["chrome://browser/content/browser.xhtml"]);
});

test("manifest version, script version, and changelog agree for packaging", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, "../theme.json"), "utf8"));
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
  assert.equal(Number.isNaN(Date.parse(manifest.updatedAt)), false);
  const modVersion = /const MOD_VERSION = "([^"]+)";/.exec(source)?.[1];
  assert.equal(modVersion, manifest.version);
  const changelog = fs.readFileSync(path.join(__dirname, "../CHANGELOG.md"), "utf8");
  const latest = /^## (\d+\.\d+\.\d+) - /m.exec(changelog)?.[1];
  assert.equal(latest, manifest.version);
});

function load(windowOverrides = {}) {
  const listeners = {};
  const context = {
    console, URL,
    Services: {
      prefs: { getStringPref: (_name, fallback) => fallback },
      prompt: { confirm: () => true },
      scriptSecurityManager: { getSystemPrincipal: () => ({}) },
      io: { newURI: (value) => value }
    },
    window: {
      addEventListener: (name, callback) => { listeners[name] = callback; },
      setTimeout: () => {},
      ...windowOverrides
    }
  };
  vm.createContext(context);
  vm.runInContext(source, context);
  return { context, listeners };
}

function el({tagName="A", text="Next", attrs={}, pagination=false, form=false}={}) {
  return {
    tagName, textContent:text, className:"", id:"",
    getAttribute:(name)=>attrs[name] ?? null,
    hasAttribute:(name)=>Object.hasOwn(attrs,name),
    classList:{contains:()=>false},
    closest:(selector)=>{
      if(selector==="form"&&form) return {};
      if(selector.includes("carousel")||selector.includes("slider")||selector.includes("recommend")||selector.includes("post-navigation")||selector.includes("article-navigation")) return null;
      return (selector.includes("pagination")||selector.includes("pager"))&&pagination?{}:null;
    },
    click(){}, scrollIntoView(){}
  };
}

test("uses rel next/prev links from the document head",()=>{
  const {context}=load();
  const link={getAttribute:(name)=>({rel:"next",href:"/page/2"})[name]??null,hasAttribute:()=>false,classList:{contains:()=>false}};
  const doc={baseURI:"https://example.test/page/1",querySelectorAll:()=>[link]};
  assert.equal(vm.runInContext("findRelPaginationUrl(1, document, 'https://example.test/page/1')",Object.assign(context,{document:doc})),"https://example.test/page/2");
});

test("uses non-rendered head rel links for pagination",()=>{
  const {context}=load();
  const link={
    tagName:"LINK",
    getAttribute:(name)=>({rel:"next",href:"/page/3"})[name]??null,
    hasAttribute:()=>false,
    classList:{contains:()=>false},
    getClientRects:()=>[]
  };
  const doc={baseURI:"https://jav.guru/page/2/",querySelectorAll:()=>[link]};
  assert.equal(vm.runInContext("findRelPaginationUrl(1, document, 'https://jav.guru/page/2/')",Object.assign(context,{document:doc})),"https://jav.guru/page/3");
});

test("ignores generic unrelated links and chooses pagination-scoped controls",()=>{
  const unrelated=el({attrs:{href:"/account/next"}});
  const pager=el({attrs:{href:"/page/2"},pagination:true});
  const doc={querySelectorAll:()=>[unrelated,pager]};
  const {context}=load({gBrowser:{selectedTab:{linkedBrowser:{contentDocument:doc}}}});
  assert.equal(vm.runInContext("findPaginationControl(1)",context),pager);
});

test("rejects form, submit, and menu controls",()=>{
  const {context}=load();
  const submit=el({tagName:"BUTTON",attrs:{type:"submit"},pagination:true,form:true});
  const menu=el({tagName:"BUTTON",attrs:{"aria-haspopup":"menu"},pagination:true});
  assert.equal(vm.runInContext("isSafeNavigationControl(submit)||isSafeNavigationControl(menu)",Object.assign(context,{submit,menu})),false);
});

test("keeps Ctrl and Meta distinct and supports aliases",()=>{
  const {context}=load();
  const result=vm.runInContext("({ctrl:matches({key:'ArrowRight',altKey:true,ctrlKey:true,metaKey:false,shiftKey:false},'Ctrl+Alt+Right'),meta:matches({key:'ArrowRight',altKey:true,ctrlKey:false,metaKey:true,shiftKey:false},'Cmd+Alt+Right'),wrong:matches({key:'ArrowRight',altKey:true,ctrlKey:true,metaKey:false,shiftKey:false},'Cmd+Alt+Right'),option:matches({key:'n',altKey:true,ctrlKey:false,metaKey:false,shiftKey:false},'Option+N'),super:matches({key:'n',altKey:false,ctrlKey:false,metaKey:true,shiftKey:false},'Super+N')})",context);
  assert.deepEqual(JSON.parse(JSON.stringify(result)),{ctrl:true,meta:true,wrong:false,option:true,super:true});
});

test("handles inaccessible contentDocument and nested editable fields",()=>{
  const browser={};
  Object.defineProperty(browser,"contentDocument",{get(){throw Error("denied")}});
  const {context}=load({gBrowser:{selectedTab:{linkedBrowser:browser}}});
  assert.equal(vm.runInContext("getPageDocument()",context),null);
  const target={tagName:"SPAN",closest:()=>({})};
  assert.equal(vm.runInContext("isEditable(target)",Object.assign(context,{target})),true);
});

test("covers numbered URL patterns and refuses page zero",()=>{
  const {context}=load();
  const values=vm.runInContext("PAGE_PATTERNS.map((p,i)=>p.build(['https://x.test/?page=3','https://x.test/?p=3','https://x.test/page/3/','https://x.test/threads/topic.9/page-3','https://x.test/list/pg-3','https://x.test/#page=3'][i],4))",context);
  assert.deepEqual(JSON.parse(JSON.stringify(values)),["https://x.test/?page=4","https://x.test/?p=4","https://x.test/page/4/","https://x.test/threads/topic.9/page-4","https://x.test/list/pg-4","https://x.test/#page=4"]);
  assert.equal(vm.runInContext("getNumberedPageUrl('https://x.test/?page=1',-1)",context),null);
});

test("ignores repeated and IME composition events",()=>{
  const {listeners}=load();
  let prevented=0;
  const event={target:{},preventDefault(){prevented++},stopPropagation(){}};
  listeners.keydown({...event,isComposing:true,repeat:false});
  listeners.keydown({...event,isComposing:false,repeat:true});
  assert.equal(prevented,0);
});

test("normalizes repeated whitespace and rejects substring-only labels",()=>{
  const {context}=load();
  const result=vm.runInContext("({label:normalizedText({getAttribute:()=>null,textContent:'  Next   page  '}),partial:matchesWords('next generation',NEXT_TEXT)})",context);
  assert.deepEqual(JSON.parse(JSON.stringify(result)),{label:"next page",partial:false});
});

test("matches exact and wildcard disabled-site rules safely",()=>{
  const {context}=load();
  context.Services.prefs.getStringPref=()=> "example.com\n*.blocked.test, invalid/path";
  const result=vm.runInContext("({exact:isSiteDisabled('https://example.com/page/1'),subdomain:isSiteDisabled('https://shop.blocked.test'),apex:isSiteDisabled('https://blocked.test'),other:isSiteDisabled('https://other.test')})",context);
  assert.deepEqual(JSON.parse(JSON.stringify(result)),{exact:true,subdomain:true,apex:false,other:false});
});

test("canonicalizes trailing-dot hostnames",()=>{
  const {context}=load();
  context.Services.prefs.getStringPref=()=> "example.com, *.blocked.test";
  const result=vm.runInContext("({newline:isSiteDisabled('https://example.com'),wildcard:isSiteDisabled('https://a.blocked.test'),trailingDot:isSiteDisabled('https://example.com./')})",context);
  assert.deepEqual(JSON.parse(JSON.stringify(result)),{newline:true,wildcard:true,trailingDot:true});
});

test("applies a configurable cooldown that expires without a stuck lock",()=>{
  const {context}=load();
  context.fakeNow=1000;
  vm.runInContext("Date.now = () => fakeNow",context);
  context.Services.prefs.getStringPref=(name,fallback)=>name.endsWith("cooldown-ms")?"500":fallback;
  const first=vm.runInContext("isCooldownActive()",context);
  context.fakeNow=1200;
  const rapid=vm.runInContext("isCooldownActive()",context);
  context.fakeNow=1500;
  const afterExpiry=vm.runInContext("isCooldownActive()",context);
  assert.deepEqual([first,rapid,afterExpiry],[false,true,false]);
});

test("clamps invalid cooldown preferences to safe bounds",()=>{
  const {context}=load();
  context.Services.prefs.getStringPref=()=> "9000";
  assert.equal(vm.runInContext("getCooldownMs()",context),5000);
  context.Services.prefs.getStringPref=()=> "-10";
  assert.equal(vm.runInContext("getCooldownMs()",context),0);
  context.Services.prefs.getStringPref=()=> "not-a-number";
  assert.equal(vm.runInContext("getCooldownMs()",context),400);
});

test("honors toast enable and duration preferences",()=>{
  let appended=0, timeoutMs=0;
  const box={
    PRIORITY_INFO_MEDIUM:1,
    getNotificationWithValue:()=>null,
    appendNotification:(_id,options)=>{appended++;assert.equal(options.label,"hello");return {close(){}}}
  };
  const {context}=load({gBrowser:{getNotificationBox:()=>box}});
  context.Services.prefs.getBoolPref=()=>true;
  context.Services.prefs.getIntPref=()=>3200;
  context.window.setTimeout=(_callback,ms)=>{timeoutMs=ms};
  vm.runInContext("showToast('hello')",context);
  assert.equal(appended,1);
  assert.equal(timeoutMs,3200);
  context.Services.prefs.getBoolPref=()=>false;
  vm.runInContext("showToast('hidden')",context);
  assert.equal(appended,1);
});

test("clamps toast duration and falls back when the preference is unavailable",()=>{
  const {context}=load();
  context.Services.prefs.getIntPref=()=>20000;
  assert.equal(vm.runInContext("getToastDuration()",context),10000);
  context.Services.prefs.getIntPref=()=>100;
  assert.equal(vm.runInContext("getToastDuration()",context),500);
  context.Services.prefs.getIntPref=()=>{throw Error("missing")};
  assert.equal(vm.runInContext("getToastDuration()",context),1800);
});

test("clamps the configurable pagination confidence threshold",()=>{
  const {context}=load();
  context.Services.prefs.getIntPref=()=>40;
  assert.equal(vm.runInContext("getConfidenceThreshold()",context),50);
  context.Services.prefs.getIntPref=()=>200;
  assert.equal(vm.runInContext("getConfidenceThreshold()",context),150);
  context.Services.prefs.getIntPref=()=>100;
  assert.equal(vm.runInContext("getConfidenceThreshold()",context),100);
});

test("excludes destructive controls, dialogs, and configured selectors",()=>{
  const {context}=load();
  const remove=el({tagName:"BUTTON",text:"Delete",pagination:true});
  const dialog=el({tagName:"BUTTON",text:"Next page",pagination:true});
  dialog.closest=(selector)=>selector.includes("dialog")?{}:null;
  const custom={matches:(selector)=>selector===".danger",closest:()=>null};
  context.Services.prefs.getStringPref=()=>".danger";
  const result=vm.runInContext("({remove:isSafeNavigationControl(remove),dialog:isSafeNavigationControl(dialog),custom:isExcludedByUserSelector(custom,document)})",Object.assign(context,{remove,dialog,custom,document:{}}));
  assert.deepEqual(JSON.parse(JSON.stringify(result)),{remove:false,dialog:false,custom:true});
});

test("keeps pagination anchors inside forms but rejects form buttons",()=>{
  const {context}=load();
  const anchor=el({tagName:"A",attrs:{href:"/page/2"},pagination:true,form:true});
  const button=el({tagName:"BUTTON",pagination:true,form:true});
  const result=vm.runInContext("({anchor:isSafeNavigationControl(anchor),button:isSafeNavigationControl(button)})",Object.assign(context,{anchor,button}));
  assert.deepEqual(JSON.parse(JSON.stringify(result)),{anchor:true,button:false});
});

test("caches shortcut preferences and invalidates them on preference changes",()=>{
  const {context}=load();
  let reads=0, observer=null;
  context.Services.prefs.getStringPref=(_name,fallback)=>{reads++;return fallback};
  context.Services.prefs.addObserver=(_name,value)=>{observer=value};
  context.Services.prefs.removeObserver=()=>{};
  vm.runInContext("observeShortcutPreferences()",context);
  vm.runInContext("getShortcuts()",context);
  vm.runInContext("getShortcuts()",context);
  assert.equal(reads,5);
  observer.observe(null,"nsPref:changed","zen-page-skip.next-shortcut");
  vm.runInContext("getShortcuts()",context);
  assert.equal(reads,10);
});

test("keeps diagnostics disabled by default and exposes opt-in local logs",()=>{
  const {context}=load();
  let logs=0;
  context.console.debug=()=>{logs++};
  context.Services.prefs.getBoolPref=()=>false;
  vm.runInContext("debugLog('quiet')",context);
  assert.equal(logs,0);
  context.Services.prefs.getBoolPref=()=>true;
  vm.runInContext("debugLog('candidate-scored',{score:80})",context);
  assert.equal(logs,1);
  assert.match(vm.runInContext("getDiagnostics()",context),/candidate-scored/);
});

test("bounds diagnostic history to the most recent 100 entries",()=>{
  const {context}=load();
  context.Services.prefs.getBoolPref=()=>true;
  vm.runInContext("for(let i=0;i<105;i++) debugLog('entry',{score:i})",context);
  const result=vm.runInContext("getDiagnostics()",context);
  assert.equal(result.split("\n").length,100);
  assert.equal(result.includes('"score":0'),false);
  assert.equal(result.includes('"score":104'),true);
});

test("recognizes multilingual labels and user-defined pagination words",()=>{
  const {context}=load();
  context.Services.prefs.getStringPref=(name,fallback)=>name.endsWith("next-words")?"続きを読む, Weiter lesen":fallback;
  const result=vm.runInContext("({chinese:matchesWords('下一页',getPaginationWords(1)),japanese:matchesWords('前へ',getPaginationWords(-1)),custom:matchesWords('続きを読む',getPaginationWords(1)),english:matchesWords('next page',getPaginationWords(1)),generic:matchesWords('continue',getPaginationWords(1))})",context);
  assert.deepEqual(JSON.parse(JSON.stringify(result)),{chinese:true,japanese:true,custom:true,english:true,generic:false});
});

test("detects navigation API availability and uses the supported fallback",()=>{
  const {context}=load();
  let loaded=null, fixed=null;
  const principal={};
  context.Services.scriptSecurityManager.getSystemPrincipal=()=>principal;
  context.Services.io.newURI=(value)=>({spec:value});
  const primary={linkedBrowser:{loadURI:(uri,options)=>{loaded={uri,options}}}};
  assert.equal(vm.runInContext("getNavigationCompatibility(tab).compatible",Object.assign(context,{tab:primary})),true);
  assert.equal(vm.runInContext("navigate(tab,'https://example.test/page/2')",Object.assign(context,{tab:primary})),true);
  assert.equal(loaded.uri.spec,"https://example.test/page/2");
  assert.equal(loaded.options.triggeringPrincipal,principal);

  const fallback={linkedBrowser:{loadURI(){throw Error("unavailable")},fixupAndLoadURIString:(url)=>{fixed=url}}};
  assert.equal(vm.runInContext("navigate(tab,'https://example.test/page/3')",Object.assign(context,{tab:fallback})),true);
  assert.equal(fixed,"https://example.test/page/3");
});

test("fails safely when browser navigation APIs are unavailable",()=>{
  const {context}=load();
  context.Services.scriptSecurityManager.getSystemPrincipal=()=>({});
  const tab={linkedBrowser:{}};
  const result=vm.runInContext("({compat:getNavigationCompatibility(tab),navigated:navigate(tab,'https://example.test/page/2')})",Object.assign(context,{tab}));
  assert.equal(result.compat.compatible,false);
  assert.equal(result.navigated,false);
});

test("reports invalid, duplicate, and common browser-reserved shortcuts",()=>{
  const {context}=load();
  context.Services.prefs.getStringPref=(name,fallback)=>{
    if(name.endsWith("next-shortcut")) return "Ctrl+T";
    if(name.endsWith("previous-shortcut")) return "Ctrl+T";
    return fallback;
  };
  const warnings=vm.runInContext("getShortcutWarnings()",context);
  assert.equal(warnings.some(x=>x.includes("identical")),true);
  assert.equal(warnings.some(x=>x.includes("common browser shortcut")),true);
  context.Services.prefs.getStringPref=(name,fallback)=>name.endsWith("next-shortcut")?"Ctrl+Banana+N":fallback;
  assert.equal(vm.runInContext("getShortcutWarnings()",context).some(x=>x.includes("Invalid next-page shortcut")),true);
});

test("default shortcuts have no known browser conflicts",()=>{
  const {context}=load();
  assert.deepEqual(JSON.parse(JSON.stringify(vm.runInContext("getShortcutWarnings()",context))),[]);
});

test("keeps target preview off by default and confirms when enabled",()=>{
  const {context}=load();
  let calls=0, message="";
  context.Services.prompt={confirm:(_window,_title,text)=>{calls++;message=text;return false}};
  context.Services.prefs.getBoolPref=()=>false;
  assert.equal(vm.runInContext("confirmNavigation('example.test/page/2')",context),true);
  assert.equal(calls,0);
  context.Services.prefs.getBoolPref=()=>true;
  assert.equal(vm.runInContext("confirmNavigation('example.test/page/2')",context),false);
  assert.equal(calls,1);
  assert.equal(message.includes("example.test/page/2"),true);
  context.Services.prompt.confirm=()=>true;
  assert.equal(vm.runInContext("confirmNavigation('next page')",context),true);
});

test("cancels preview safely when the prompt API is unavailable",()=>{
  const {context}=load();
  context.Services.prefs.getBoolPref=()=>true;
  context.Services.prompt=undefined;
  assert.equal(vm.runInContext("confirmNavigation('next page')",context),false);
});

test("preview descriptions omit query strings and fragments",()=>{
  const {context}=load();
  assert.equal(vm.runInContext("describeNavigationTarget('https://example.test/page/2?token=secret#part')",context),"page: https://example.test/page/2");
});

test("keeps malformed relative-control previews from throwing",()=>{
  const {context}=load();
  assert.equal(vm.runInContext("describeControlTarget('http://[','https://example.test/page/1','Next')",context),"Next");
  assert.equal(vm.runInContext("describeControlTarget('/page/2','https://example.test/page/1','Next')",context),"Next: https://example.test/page/2");
});

test("builds direct URLs for every supported page-number pattern",()=>{
  const {context}=load();
  const values=vm.runInContext("['https://x.test/?page=2','https://x.test/?p=2','https://x.test/page/2/','https://x.test/#page=2'].map(url=>getSpecificPageUrl(url,7))",context);
  assert.deepEqual(JSON.parse(JSON.stringify(values)),["https://x.test/?page=7","https://x.test/?p=7","https://x.test/page/7/","https://x.test/#page=7"]);
  assert.equal(vm.runInContext("getSpecificPageUrl('https://x.test/no-pages',7)",context),null);
  assert.equal(vm.runInContext("getSpecificPageUrl('https://x.test/?page=2',0)",context),null);
});

test("prompts for a page number and navigates only after valid input",()=>{
  const {context}=load();
  let loaded=null;
  const browser={currentURI:{spec:"https://example.test/?page=2"},loadURI:(uri)=>{loaded=uri}};
  context.window.gBrowser={selectedTab:{linkedBrowser:browser}};
  context.Services.prompt={prompt:(_window,_title,_message,input)=>{input.value="4";return true}};
  context.Services.scriptSecurityManager.getSystemPrincipal=()=>({});
  context.Services.io.newURI=(value)=>value;
  context.Services.prefs.getBoolPref=()=>false;
  vm.runInContext("jumpToPage()",context);
  assert.equal(loaded,"https://example.test/?page=4");
});

test("rejects invalid page numbers and respects prompt cancellation",()=>{
  const {context}=load();
  let loaded=null;
  const browser={currentURI:{spec:"https://example.test/?page=2"},loadURI:(uri)=>{loaded=uri}};
  context.window.gBrowser={selectedTab:{linkedBrowser:browser}};
  context.Services.scriptSecurityManager.getSystemPrincipal=()=>({});
  context.Services.io.newURI=(value)=>value;
  context.Services.prefs.getBoolPref=()=>false;
  context.Services.prompt={prompt:(_window,_title,_message,input)=>{input.value="0";return true}};
  vm.runInContext("jumpToPage()",context);
  assert.equal(loaded,null);
  context.Services.prompt.prompt=()=>false;
  vm.runInContext("jumpToPage()",context);
  assert.equal(loaded,null);
});

test("matches site rules for canonical trailing-dot hostnames",()=>{
  const {context}=load();
  context.Services.prefs.getStringPref=(name,fallback)=>name.endsWith("site-rules")?JSON.stringify({
    "example.test":{nextSelector:"a.next"},
    "*.sub.test":{previousSelector:"a.previous"}
  }):fallback;
  const exact=vm.runInContext("getSiteRule('https://example.test./page/1')",context);
  const wildcard=vm.runInContext("getSiteRule('https://shop.sub.test./page/1')",context);
  assert.equal(exact.nextSelector,"a.next");
  assert.equal(wildcard.previousSelector,"a.previous");
});

test("loads exact and wildcard site rules with bounded thresholds",()=>{
  const {context}=load();
  context.Services.prefs.getStringPref=(name,fallback)=>name.endsWith("site-rules")?JSON.stringify({
    "example.test":{nextWords:["More items"],confidenceThreshold:90},
    "*.sub.test":{previousWords:["Older results"],confidenceThreshold:200}
  }):fallback;
  const exact=vm.runInContext("getSiteRule('https://example.test/page/1')",context);
  const wildcard=vm.runInContext("getSiteRule('https://shop.sub.test/page/1')",context);
  assert.deepEqual(JSON.parse(JSON.stringify(exact.nextWords)),["more items"]);
  assert.equal(exact.confidenceThreshold,90);
  assert.deepEqual(JSON.parse(JSON.stringify(wildcard.previousWords)),["older results"]);
  assert.equal(wildcard.confidenceThreshold,150);
});

test("prioritizes safe per-site selectors before generic scoring",()=>{
  const button=el({tagName:"BUTTON",text:"Load more",attrs:{type:"button"}});
  const doc={querySelector:()=>button,querySelectorAll:()=>[]};
  const {context}=load({gBrowser:{selectedTab:{linkedBrowser:{currentURI:{spec:"https://example.test/page/1"},contentDocument:doc}}}});
  context.Services.prefs.getStringPref=(name,fallback)=>name.endsWith("site-rules")?JSON.stringify({"example.test":{nextSelector:".load-more"}}):fallback;
  assert.equal(vm.runInContext("findPaginationControl(1)",context),button);
});

test("ignores invalid site-rule JSON",()=>{
  const {context}=load();
  context.Services.prefs.getStringPref=(name,fallback)=>name.endsWith("site-rules")?"{bad json":fallback;
  assert.equal(vm.runInContext("getSiteRule('https://example.test')",context),null);
});

test("detects infinite-scroll indicators and honors site overrides",()=>{
  const {context}=load();
  const feed={querySelector:(selector)=>selector.includes('[role="feed"]')?{}:null};
  const paginated={querySelector:(selector)=>selector.includes('nav[class*="pagination"]')?{}:null};
  const result=vm.runInContext("({detected:isInfiniteScrollPage(feed),skip:shouldSkipInfiniteScroll(feed,null),allowed:shouldSkipInfiniteScroll(feed,{infiniteScroll:'allow'}),blocked:shouldSkipInfiniteScroll(feed,{infiniteScroll:'block'}),custom:shouldSkipInfiniteScroll(feed,{nextSelector:'a.next'}),explicit:shouldSkipInfiniteScroll(paginated,null)})",Object.assign(context,{feed,paginated}));
  assert.deepEqual(JSON.parse(JSON.stringify(result)),{detected:true,skip:true,allowed:false,blocked:true,custom:false,explicit:false});
});

test("exports a versioned settings snapshot",()=>{
  const {context}=load();
  context.Services.prefs.getBoolPref=(_name,fallback)=>fallback;
  context.Services.prefs.getIntPref=(_name,fallback)=>fallback;
  context.Services.prefs.getStringPref=(_name,fallback)=>fallback;
  const snapshot=JSON.parse(vm.runInContext("exportSettings()",context));
  assert.equal(snapshot.schemaVersion,1);
  assert.equal(snapshot.settings["next-shortcut"],"Alt+]");
  assert.equal(snapshot.settings["toast-enabled"],true);
});

test("imports valid settings selectively and clamps numeric values",()=>{
  const {context}=load();
  const written={};
  context.Services.prefs.prefHasUserValue=()=>false;
  context.Services.prefs.clearUserPref=(name)=>{delete written[name]};
  context.Services.prefs.getBoolPref=(_name,fallback)=>fallback;
  context.Services.prefs.getIntPref=(_name,fallback)=>fallback;
  context.Services.prefs.setStringPref=(name,value)=>{written[name]=value};
  context.Services.prefs.setBoolPref=(name,value)=>{written[name]=value};
  context.Services.prefs.setIntPref=(name,value)=>{written[name]=value};
  const payload=JSON.stringify({schemaVersion:1,settings:{
    "next-shortcut":"Ctrl+Alt+Right",
    "toast-enabled":false,
    "toast-duration-ms":20000,
    "unknown-setting":"ignored"
  }});
  const result=vm.runInContext("importSettings(payload)",Object.assign(context,{payload}));
  assert.equal(result.success,true);
  assert.equal(written["zen-page-skip.next-shortcut"],"Ctrl+Alt+Right");
  assert.equal(written["zen-page-skip.toast-enabled"],false);
  assert.equal(written["zen-page-skip.toast-duration-ms"],10000);
  assert.deepEqual(JSON.parse(JSON.stringify(result.ignored)),["unknown-setting"]);
});

test("rejects malformed imports and invalid shortcut values",()=>{
  const {context}=load();
  assert.equal(vm.runInContext("importSettings('{bad json').success",context),false);
  const payload=JSON.stringify({schemaVersion:1,settings:{"next-shortcut":"Ctrl+Unknown+X"}});
  const result=vm.runInContext("importSettings(payload)",Object.assign(context,{payload}));
  assert.equal(result.success,false);
  assert.deepEqual(JSON.parse(JSON.stringify(result.rejected)),["next-shortcut"]);
});

test("supports per-site URL templates for next, previous, and direct page jumps",()=>{
  const {context}=load();
  context.Services.prefs.getStringPref=(name,fallback)=>name.endsWith("site-rules")?JSON.stringify({
    "example.test":{pageTemplate:"/archive/page/{page}"}
  }):fallback;
  assert.equal(vm.runInContext("getCustomNumberedPageUrl('https://example.test/archive/page/3',1)",context),"https://example.test/archive/page/4");
  assert.equal(vm.runInContext("getCustomNumberedPageUrl('https://example.test/archive/page/3',-1)",context),"https://example.test/archive/page/2");
  assert.equal(vm.runInContext("getSpecificPageUrl('https://example.test/archive/page/3',8)",context),"https://example.test/archive/page/8");
});

test("rejects unsafe or malformed custom URL templates",()=>{
  const {context}=load();
  context.Services.prefs.getStringPref=(name,fallback)=>name.endsWith("site-rules")?JSON.stringify({
    "example.test":{pageTemplate:"https://evil.test/page/{page}"}
  }):fallback;
  assert.equal(vm.runInContext("getCustomPageUrl('https://example.test/page/2',3)",context),null);
  context.Services.prefs.getStringPref=(name,fallback)=>name.endsWith("site-rules")?JSON.stringify({
    "example.test":{pageTemplate:"/page/{page}/{page}"}
  }):fallback;
  assert.equal(vm.runInContext("getCustomPageUrl('https://example.test/page/2/3',4)",context),null);
});

test("supports per-site enable/disable and action overrides",()=>{
  const {context}=load();
  context.Services.prefs.getStringPref=(name,fallback)=>name.endsWith("site-rules")?JSON.stringify({
    "example.test":{enabled:false,action:"click"},
    "*.sub.test":{enabled:true,action:"url"}
  }):fallback;
  const disabled=vm.runInContext("getSiteRule('https://example.test/page/1')",context);
  const wildcard=vm.runInContext("getSiteRule('https://shop.sub.test/page/1')",context);
  assert.equal(disabled.enabled,false);
  assert.equal(disabled.action,"click");
  assert.equal(wildcard.enabled,true);
  assert.equal(wildcard.action,"url");
});

test("site action url skips controls while click mode refuses URL fallback",()=>{
  const {context}=load();
  let loaded=null, clicked=0;
  const browser={currentURI:{spec:"https://example.test/?page=2"},contentDocument:{querySelectorAll:()=>[]},loadURI:(uri)=>{loaded=uri}};
  context.window.gBrowser={selectedTab:{linkedBrowser:browser}};
  context.Services.getBoolPref=()=>false;
  context.Services.prefs.getBoolPref=()=>false;
  context.Services.scriptSecurityManager.getSystemPrincipal=()=>({});
  context.Services.io.newURI=(value)=>value;
  context.Services.prefs.getStringPref=(name,fallback)=>name.endsWith("site-rules")?JSON.stringify({"example.test":{enabled:true,action:"url"}}):fallback;
  vm.runInContext("findPaginationControl = () => ({click(){clicked++}})",Object.assign(context,{clicked:0}));
  vm.runInContext("jump(1)",context);
  assert.equal(loaded,"https://example.test/?page=3");

  loaded=null;
  context.Services.prefs.getStringPref=(name,fallback)=>name.endsWith("site-rules")?JSON.stringify({"example.test":{enabled:true,action:"click"}}):fallback;
  vm.runInContext("findPaginationControl = () => null",context);
  vm.runInContext("jump(1)",context);
  assert.equal(loaded,null);
});

test("uses the live document and URL after SPA route changes and history traversal",()=>{
  const first=el({text:"Next",attrs:{href:"/page/2"},pagination:true});
  const second=el({text:"Previous",attrs:{href:"/page/1"},pagination:true});
  const browser={currentURI:{spec:"https://example.test/page/1"},contentDocument:{querySelectorAll:()=>[first]}};
  const {context}=load({gBrowser:{selectedTab:{linkedBrowser:browser}}});
  assert.equal(vm.runInContext("getCurrentUrl()",context),"https://example.test/page/1");
  assert.equal(vm.runInContext("findPaginationControl(1)",context),first);

  // Simulate pushState updating the current URI and the SPA replacing its controls.
  browser.currentURI.spec="https://example.test/page/2";
  browser.contentDocument={querySelectorAll:()=>[second]};
  assert.equal(vm.runInContext("getCurrentUrl()",context),"https://example.test/page/2");
  assert.equal(vm.runInContext("findPaginationControl(-1)",context),second);

  // Simulate browser back restoring the prior route and its live DOM.
  browser.currentURI.spec="https://example.test/page/1";
  browser.contentDocument={querySelectorAll:()=>[first]};
  assert.equal(vm.runInContext("findPaginationControl(1)",context),first);
});

test("validates numbered URL fallbacks against observed same-origin pages",()=>{
  const {context}=load();
  const doc=(hrefs)=>({querySelectorAll:()=>hrefs.map(href=>({href,getAttribute:()=>href}))});
  const valid=vm.runInContext("validateNumberedFallback(current,target,document)",Object.assign(context,{
    current:"https://example.test/?page=2",
    target:"https://example.test/?page=3",
    document:doc(["https://example.test/?page=1","https://example.test/?page=3"])
  }));
  assert.equal(valid.valid,true);
  assert.deepEqual(JSON.parse(JSON.stringify(valid.observedPages)),[1,3]);

  const invalid=vm.runInContext("validateNumberedFallback(current,target,document)",Object.assign(context,{
    current:"https://example.test/?page=3",
    target:"https://example.test/?page=4",
    document:doc(["https://example.test/?page=1","https://example.test/?page=2","https://other.test/?page=4"])
  }));
  assert.equal(invalid.valid,false);
  assert.equal(invalid.reason,"target-not-observed");
});

test("preserves URL fallback when page links are unavailable",()=>{
  const {context}=load();
  const result=vm.runInContext("validateNumberedFallback('https://example.test/?page=2','https://example.test/?page=3',{querySelectorAll:()=>[]})",context);
  assert.equal(result.valid,true);
  assert.equal(result.reason,"no-observed-page-links");
});

test("detects hash-only routes and verifies actual content changes",()=>{
  const {context}=load();
  assert.equal(vm.runInContext("isHashOnlyNavigation('https://x.test/page#page=1','https://x.test/page#page=2')",context),true);
  assert.equal(vm.runInContext("isHashOnlyNavigation('https://x.test/page/1','https://x.test/page/2')",context),false);
  const messages=[];
  let callback=null;
  const browser={contentWindow:{location:{hash:"#page=1"}},contentDocument:{body:{innerText:"old page"}}};
  context.window.gBrowser={selectedTab:{linkedBrowser:browser}};
  context.window.setTimeout=(fn)=>{callback=fn};
  vm.runInContext("showToast = (message) => toastMessages.push(message)",Object.assign(context,{toastMessages:messages}));
  assert.equal(vm.runInContext("navigateHashTarget(tab,'https://x.test/page#page=2','verify')",Object.assign(context,{tab:{linkedBrowser:browser}})),true);
  assert.equal(browser.contentWindow.location.hash,"#page=2");
  browser.contentDocument.body.innerText="new page";
  callback();
  assert.equal(messages.includes("Page content updated"),true);
});

test("reports unchanged hash fragments instead of claiming successful pagination",()=>{
  const {context}=load();
  const messages=[];
  const callbacks=[];
  const browser={contentWindow:{location:{hash:"#page=1"}},contentDocument:{body:{innerText:"same page"}}};
  context.window.gBrowser={selectedTab:{linkedBrowser:browser}};
  context.window.setTimeout=(fn)=>{callbacks.push(fn)};
  vm.runInContext("showToast = (message) => toastMessages.push(message)",Object.assign(context,{toastMessages:messages}));
  vm.runInContext("navigateHashTarget(tab,'https://x.test/page#page=2','verify')",Object.assign(context,{tab:{linkedBrowser:browser}}));
  while(callbacks.length) callbacks.shift()();
  assert.equal(messages.includes("Fragment changed, but page content did not update"),true);
});

test("allows explicit hash mode overrides and blocks disabled site rules before rel navigation",()=>{
  const {context}=load();
  const messages=[];
  const browser={currentURI:{spec:"https://x.test/page#page=1"},contentWindow:{location:{hash:"#page=1"}},contentDocument:{body:{innerText:"same"}}};
  context.window.gBrowser={selectedTab:{linkedBrowser:browser}};
  context.Services.prefs.getStringPref=(name,fallback)=>name.endsWith("site-rules")?JSON.stringify({"x.test":{enabled:false,hashMode:"disable"}}):fallback;
  context.Services.prefs.getBoolPref=()=>false;
  vm.runInContext("showToast = (message) => toastMessages.push(message)",Object.assign(context,{toastMessages:messages}));
  vm.runInContext("findRelPaginationUrl = () => 'https://x.test/page#page=2'",context);
  vm.runInContext("jump(1)",context);
  assert.equal(browser.contentWindow.location.hash,"#page=1");
  assert.equal(messages.includes("Disabled by this site's rule"),true);
});

test("passes enabled and duration preferences to Zen native toasts",async()=>{
  const label={textContent:"",removeAttribute(){}};
  const toast={_messageId:"zen-page-skip-toast",querySelector:()=>label};
  const container={children:[toast]};
  let nativeCall=null;
  const {context}=load();
  context.document={getElementById:()=>container};
  context.window.gZenUIManager={showToast:(id,options)=>{nativeCall={id,options};return Promise.resolve()}};
  context.Services.prefs.getBoolPref=()=>true;
  context.Services.prefs.getIntPref=()=>2700;
  vm.runInContext("showToast('native message')",context);
  await Promise.resolve();
  assert.deepEqual(JSON.parse(JSON.stringify(nativeCall)),{id:"zen-page-skip-toast",options:{timeout:2700}});
  assert.equal(label.textContent,"native message");
});

test("keeps host toast manager getter failures from escaping",()=>{
  const {context}=load();
  const messages=[];
  context.Services.prefs.getBoolPref=()=>true;
  context.Services.prefs.getIntPref=()=>1800;
  context.window.gBrowser={getNotificationBox:()=>({
    PRIORITY_INFO_MEDIUM:1,
    getNotificationWithValue:()=>null,
    appendNotification:(id,options)=>{messages.push(options.label);return {close(){}}}
  })};
  Object.defineProperty(context.window,"gZenUIManager",{get(){throw Error("host API unavailable")}});
  assert.doesNotThrow(()=>vm.runInContext("showToast('safe fallback')",context));
  assert.deepEqual(messages,["safe fallback"]);
});

test("falls back to the notification bar when the native toast API fails",()=>{
  let appended=0, timeoutMs=0;
  const box={PRIORITY_INFO_MEDIUM:1,getNotificationWithValue:()=>null,appendNotification:()=>{appended++;return {close(){}}}};
  const {context}=load({gBrowser:{getNotificationBox:()=>box}});
  context.window.gZenUIManager={showToast:()=>{throw Error("unsupported")}};
  context.Services.prefs.getBoolPref=()=>true;
  context.Services.prefs.getIntPref=()=>2400;
  context.window.setTimeout=(_callback,ms)=>{timeoutMs=ms};
  vm.runInContext("showToast('fallback message')",context);
  assert.equal(appended,1);
  assert.equal(timeoutMs,2400);
});

test("validates and clamps imported cooldown strings",()=>{
  const {context}=load();
  const written={};
  context.Services.prefs.setStringPref=(name,value)=>{written[name]=value};
  const valid=JSON.stringify({schemaVersion:1,settings:{"cooldown-ms":"9000"}});
  const result=vm.runInContext("importSettings(payload)",Object.assign(context,{payload:valid}));
  assert.equal(result.success,true);
  assert.equal(written["zen-page-skip.cooldown-ms"],"5000");
  const invalid=JSON.stringify({schemaVersion:1,settings:{"cooldown-ms":"not-a-number"}});
  const rejected=vm.runInContext("importSettings(payload)",Object.assign(context,{payload:invalid}));
  assert.equal(rejected.success,false);
  assert.deepEqual(JSON.parse(JSON.stringify(rejected.rejected)),["cooldown-ms"]);
});


test("increments, decrements, and reads hash-based page numbers",()=>{
  const {context}=load();
  assert.equal(vm.runInContext("getPageNumberFromUrl('https://x.test/archive#page=4')",context),4);
  assert.equal(vm.runInContext("getNumberedPageUrl('https://x.test/archive#page=4',1)",context),"https://x.test/archive#page=5");
  assert.equal(vm.runInContext("getNumberedPageUrl('https://x.test/archive#page=4',-1)",context),"https://x.test/archive#page=3");
  assert.equal(vm.runInContext("getNumberedPageUrl('https://x.test/archive#page=1',-1)",context),null);
});

test("validates hash-based numbered fallbacks against observed same-origin pages",()=>{
  const {context}=load();
  const document={querySelectorAll:()=>[
    {href:"https://example.test/archive#page=1",getAttribute:()=>"#page=1"},
    {href:"https://example.test/archive#page=3",getAttribute:() => "#page=3"}
  ]};
  const result=vm.runInContext(
    "validateNumberedFallback('https://example.test/archive#page=2','https://example.test/archive#page=3',document)",
    Object.assign(context,{document})
  );
  assert.equal(result.valid,true);
  assert.deepEqual(JSON.parse(JSON.stringify(result.observedPages)),[1,3]);
});


test("normalizes safe HTTP URLs and rejects unsafe schemes or credentials",()=>{
  const {context}=load();
  const result=vm.runInContext("({canonical:normalizeNavigationUrl('HTTPS://EXAMPLE.TEST:443/page/2'),trailingDot:normalizeNavigationUrl('https://example.test./page/2'),relative:normalizeNavigationUrl('../page%202?sort=recent#section','https://example.test/archive/page/1'),javascript:normalizeNavigationUrl('javascript:alert(1)'),data:normalizeNavigationUrl('data:text/html,unsafe'),credentials:normalizeNavigationUrl('https://user:pass@example.test/page/2')})",context);
  assert.deepEqual(JSON.parse(JSON.stringify(result)),{
    canonical:"https://example.test/page/2",
    trailingDot:"https://example.test/page/2",
    relative:"https://example.test/archive/page%202?sort=recent#section",
    javascript:null,
    data:null,
    credentials:null
  });
});

test("rejects canonical self-navigation before invoking browser APIs",()=>{
  const {context}=load();
  let loads=0;
  const tab={linkedBrowser:{
    currentURI:{spec:"https://EXAMPLE.test:443/page/2"},
    loadURI(){loads++}
  }};
  const result=vm.runInContext("navigate(tab,'https://example.test/page/2')",Object.assign(context,{tab}));
  assert.equal(result,false);
  assert.equal(loads,0);
});

test("rejects unsafe navigation targets before invoking browser APIs",()=>{
  const {context}=load();
  let loads=0;
  const tab={linkedBrowser:{
    currentURI:{spec:"https://example.test/page/1"},
    loadURI(){loads++}
  }};
  const result=vm.runInContext("navigate(tab,'javascript:alert(1)')",Object.assign(context,{tab}));
  assert.equal(result,false);
  assert.equal(loads,0);
});

test("validates every known imported setting before writing any preference",()=>{
  const {context}=load();
  let writes=0;
  context.Services.prefs.setStringPref=()=>{writes++};
  context.Services.prefs.setBoolPref=()=>{writes++};
  context.Services.prefs.setIntPref=()=>{writes++};
  const payload=JSON.stringify({schemaVersion:1,settings:{
    "next-shortcut":"Ctrl+Alt+Right",
    "toast-enabled":false,
    "cooldown-ms":"invalid"
  }});
  const result=vm.runInContext("importSettings(payload)",Object.assign(context,{payload}));
  assert.equal(result.success,false);
  assert.deepEqual(JSON.parse(JSON.stringify(result.imported)),[]);
  assert.deepEqual(JSON.parse(JSON.stringify(result.rejected)),["cooldown-ms"]);
  assert.equal(writes,0);
});

test("contains unexpected pagination and direct-jump failures",()=>{
  const {context}=load();
  const messages=[];
  vm.runInContext("showToast=(message)=>toastMessages.push(message)",Object.assign(context,{toastMessages:messages}));
  vm.runInContext("jumpInternal=()=>{throw Error('pagination failure')}",context);
  vm.runInContext("jump(1)",context);
  vm.runInContext("jumpToPageInternal=()=>{throw Error('jump failure')}",context);
  vm.runInContext("jumpToPage()",context);
  assert.equal(messages.includes("Pagination failed safely; see local diagnostics"),true);
  assert.equal(messages.includes("Jump failed safely; see local diagnostics"),true);
});


test("rejects malformed site-rule JSON in an imported settings snapshot",()=>{
  const {context}=load();
  let writes=0;
  context.Services.prefs.setStringPref=()=>{writes++};
  const payload=JSON.stringify({schemaVersion:1,settings:{
    "next-shortcut":"Ctrl+Alt+Right",
    "site-rules":"{invalid"
  }});
  const result=vm.runInContext("importSettings(payload)",Object.assign(context,{payload}));
  assert.equal(result.success,false);
  assert.deepEqual(JSON.parse(JSON.stringify(result.imported)),[]);
  assert.deepEqual(JSON.parse(JSON.stringify(result.rejected)),["site-rules"]);
  assert.equal(writes,0);
});


test("rolls back earlier preference writes when a later import write fails",()=>{
  const {context}=load();
  const stored={
    "zen-page-skip.next-shortcut":"Alt+]",
    "zen-page-skip.toast-enabled":true
  };
  context.Services.prefs.prefHasUserValue=()=>true;
  context.Services.prefs.getStringPref=(name,fallback)=>stored[name] ?? fallback;
  context.Services.prefs.getBoolPref=(name,fallback)=>stored[name] ?? fallback;
  context.Services.prefs.setStringPref=(name,value)=>{stored[name]=value};
  context.Services.prefs.setBoolPref=(name,value)=>{
    if(name.endsWith("toast-enabled")&&value===false) throw Error("preference is locked");
    stored[name]=value;
  };
  const payload=JSON.stringify({schemaVersion:1,settings:{
    "next-shortcut":"Ctrl+Alt+Right",
    "toast-enabled":false
  }});
  const result=vm.runInContext("importSettings(payload)",Object.assign(context,{payload}));
  assert.equal(result.success,false);
  assert.deepEqual(JSON.parse(JSON.stringify(result.imported)),[]);
  assert.deepEqual(JSON.parse(JSON.stringify(result.rejected)),["toast-enabled"]);
  assert.equal(stored["zen-page-skip.next-shortcut"],"Alt+]");
  assert.equal(stored["zen-page-skip.toast-enabled"],true);
});


test("restores default preferences without creating user values after a failed import",()=>{
  const {context}=load();
  const stored={};
  const defaults={
    "zen-page-skip.next-shortcut":"Alt+]",
    "zen-page-skip.toast-enabled":true
  };
  context.Services.prefs.prefHasUserValue=(name)=>Object.hasOwn(stored,name);
  context.Services.prefs.clearUserPref=(name)=>{delete stored[name]};
  context.Services.prefs.getStringPref=(name,fallback)=>stored[name] ?? defaults[name] ?? fallback;
  context.Services.prefs.getBoolPref=(name,fallback)=>stored[name] ?? defaults[name] ?? fallback;
  context.Services.prefs.setStringPref=(name,value)=>{stored[name]=value};
  context.Services.prefs.setBoolPref=(name,value)=>{
    if(name.endsWith("toast-enabled")&&value===false) throw Error("preference is locked");
    stored[name]=value;
  };
  const payload=JSON.stringify({schemaVersion:1,settings:{
    "next-shortcut":"Ctrl+Alt+Right",
    "toast-enabled":false
  }});
  const result=vm.runInContext("importSettings(payload)",Object.assign(context,{payload}));
  assert.equal(result.success,false);
  assert.deepEqual(JSON.parse(JSON.stringify(result.rejected)),["toast-enabled"]);
  assert.deepEqual(stored,{});
  assert.equal(context.Services.prefs.getStringPref("zen-page-skip.next-shortcut",""),"Alt+]");
});

test("validates imported site-rule selectors and same-origin page templates",()=>{
  const {context}=load();
  let writes=0;
  context.document={createElement:()=>({matches:(selector)=>{if(selector==="[")throw Error("invalid selector");return false}})};
  context.Services.prefs.prefHasUserValue=()=>false;
  context.Services.prefs.clearUserPref=()=>{};
  context.Services.prefs.setStringPref=()=>{writes++};
  const validRules=JSON.stringify({"example.test":{
    nextSelector:"a.next",
    nextWords:["Next page"],
    confidenceThreshold:90,
    pageTemplate:"/archive/page/{page}",
    action:"url",
    hashMode:"verify"
  }});
  const validPayload=JSON.stringify({schemaVersion:1,settings:{"site-rules":validRules}});
  const valid=vm.runInContext("importSettings(payload)",Object.assign(context,{payload:validPayload}));
  assert.equal(valid.success,true);
  assert.equal(writes,1);

  const invalidRules=[
    JSON.stringify({"-example.test":{enabled:true}}),
    JSON.stringify({"example-.test":{enabled:true}}),
    JSON.stringify({"example..test":{enabled:true}}),
    JSON.stringify({["a".repeat(64)+".test"]:{enabled:true}}),
    JSON.stringify({"example.test":{nextSelector:"["}}),
    JSON.stringify({"example.test":{pageTemplate:"https://evil.test/page/{page}"}}),
    JSON.stringify({"example.test":{action:"execute"}}),
    JSON.stringify({"example.test":{nextWords:[""]}})
  ];
  for(const rules of invalidRules){
    const payload=JSON.stringify({schemaVersion:1,settings:{"site-rules":rules}});
    const result=vm.runInContext("importSettings(payload)",Object.assign(context,{payload}));
    assert.equal(result.success,false);
    assert.deepEqual(JSON.parse(JSON.stringify(result.imported)),[]);
    assert.deepEqual(JSON.parse(JSON.stringify(result.rejected)),["site-rules"]);
  }
  assert.equal(writes,1);
});


test("blocks repeated pending destinations and backtracks in a navigation cycle",()=>{
  const {context}=load();
  let loads=0;
  const browser={
    currentURI:{spec:"https://example.test/page/1"},
    loadURI(){loads++},
    addEventListener(){},
    removeEventListener(){}
  };
  const tab={linkedBrowser:browser};
  context.Services.scriptSecurityManager.getSystemPrincipal=()=>({});
  context.Services.io.newURI=(value)=>value;
  const first=vm.runInContext("navigate(tab,'https://example.test/page/2')",Object.assign(context,{tab}));
  const repeated=vm.runInContext("navigate(tab,'https://example.test/page/2')",context);
  browser.currentURI.spec="https://example.test/page/2";
  const backtrack=vm.runInContext("navigate(tab,'https://example.test/page/1')",context);
  assert.deepEqual([first,repeated,backtrack,loads],[true,false,false,1]);
});

test("clears the pending cycle guard after the destination page is shown",()=>{
  const {context}=load();
  let loads=0;
  const listeners={};
  const browser={
    currentURI:{spec:"https://example.test/page/1"},
    loadURI(){loads++},
    addEventListener:(name,callback)=>{listeners[name]=callback},
    removeEventListener:(name)=>{delete listeners[name]}
  };
  const tab={linkedBrowser:browser};
  context.Services.scriptSecurityManager.getSystemPrincipal=()=>({});
  context.Services.io.newURI=(value)=>value;
  assert.equal(vm.runInContext("navigate(tab,'https://example.test/page/2')",Object.assign(context,{tab})),true);
  browser.currentURI.spec="https://example.test/page/2";
  listeners.pageshow();
  assert.equal(vm.runInContext("navigate(tab,'https://example.test/page/1')",context),true);
  assert.equal(loads,2);
});


test("rejects hidden controls and controls inside unrelated carousel widgets",()=>{
  const {context}=load();
  const hidden=el({attrs:{href:"/page/2",hidden:""}});
  const carousel=el({attrs:{href:"/carousel/next"}});
  carousel.closest=(selector)=>selector.includes("carousel")?{}:null;
  const hiddenByLayout=el({attrs:{href:"/page/2"}});
  hiddenByLayout.getClientRects=()=>[];
  const result=vm.runInContext("({hidden:isSafeNavigationControl(hidden),carousel:isSafeNavigationControl(carousel),layout:isSafeNavigationControl(hiddenByLayout)})",Object.assign(context,{hidden,carousel,hiddenByLayout}));
  assert.deepEqual(JSON.parse(JSON.stringify(result)),{hidden:false,carousel:false,layout:false});
});

test("prefers pagination landmarks over generic navigation and carousel Next links",()=>{
  const {context}=load();
  const globalNext=el({text:"Next",attrs:{href:"/next"}});
  globalNext.closest=()=>null;
  const carouselNext=el({text:"Next",attrs:{href:"/carousel/next"}});
  carouselNext.closest=(selector)=>selector.includes("carousel")?{}:null;
  const pagerNext=el({text:"Next",attrs:{href:"/page/2"},pagination:true});
  const doc={querySelectorAll:()=>[globalNext,carouselNext,pagerNext]};
  const browser={currentURI:{spec:"https://example.test/page/1"},contentDocument:doc};
  context.window.gBrowser={selectedTab:{linkedBrowser:browser}};
  assert.equal(vm.runInContext("findPaginationControl(1)",context),pagerNext);
});


test("uses accessible names from aria-label, title, and aria-labelledby",()=>{
  const {context}=load();
  const label={textContent:"Next page"};
  const labelled={ownerDocument:{getElementById:(id)=>id==="next-label"?label:null},getAttribute:(name)=>name==="aria-labelledby"?"next-label":null,textContent:""};
  const result=vm.runInContext("({aria:normalizedText({getAttribute:(name)=>name==='aria-label'?'Next page':null,textContent:''}),title:normalizedText({getAttribute:(name)=>name==='title'?'Next page':null,textContent:''}),referenced:normalizedText(labelled)})",Object.assign(context,{labelled}));
  assert.deepEqual(JSON.parse(JSON.stringify(result)),{aria:"next page",title:"next page",referenced:"next page"});
});

test("selects icon-only pagination controls when accessible metadata identifies direction",()=>{
  const {context}=load();
  const aria=el({text:"",attrs:{href:"/page/2","aria-label":"Next page"},pagination:true});
  const title=el({text:"",attrs:{href:"/page/3",title:"Next page"},pagination:true});
  const rel=el({text:"",attrs:{href:"/page/4",rel:"next"},pagination:true});
  const doc={querySelectorAll:()=>[aria,title,rel]};
  context.window.gBrowser={selectedTab:{linkedBrowser:{currentURI:{spec:"https://example.test/page/1"},contentDocument:doc}}};
  assert.equal(vm.runInContext("findPaginationControl(1)",context),rel);
});


test("allows individual keyboard shortcuts to be explicitly disabled",()=>{
  const {context}=load();
  context.Services.prefs.prefHasUserValue=(name)=>name.endsWith("next-shortcut");
  context.Services.prefs.getStringPref=(name,fallback)=>name.endsWith("next-shortcut")?"":fallback;
  const shortcuts=vm.runInContext("getShortcuts()",context);
  assert.equal(shortcuts.next,"");
  assert.equal(shortcuts.previous,"Alt+[");
  assert.equal(shortcuts.jump,"Alt+Shift+P");
  assert.deepEqual(JSON.parse(JSON.stringify(vm.runInContext("getShortcutWarnings()",context))),[]);
  assert.equal(vm.runInContext("matches(event,'')",Object.assign(context,{event:{key:']',altKey:true,ctrlKey:false,metaKey:false,shiftKey:false}})),false);
});

test("does not consume a keyboard event for a disabled shortcut",()=>{
  const {context,listeners}=load();
  context.Services.prefs.prefHasUserValue=(name)=>name.endsWith("next-shortcut");
  context.Services.prefs.getStringPref=(name,fallback)=>name.endsWith("next-shortcut")?"":fallback;
  let prevented=0;
  listeners.keydown({key:"]",altKey:true,ctrlKey:false,metaKey:false,shiftKey:false,target:{},repeat:false,isComposing:false,preventDefault(){prevented++},stopPropagation(){}});
  assert.equal(prevented,0);
});

test("imports an empty shortcut as an explicit disabled binding",()=>{
  const {context}=load();
  let saved=null;
  context.Services.prefs.prefHasUserValue=()=>false;
  context.Services.prefs.getBoolPref=(_name,fallback)=>fallback;
  context.Services.prefs.getIntPref=(_name,fallback)=>fallback;
  context.Services.prefs.setStringPref=(name,value)=>{if(name.endsWith("next-shortcut"))saved=value};
  const payload=JSON.stringify({schemaVersion:1,settings:{"next-shortcut":""}});
  const result=vm.runInContext("importSettings(payload)",Object.assign(context,{payload}));
  assert.equal(result.success,true);
  assert.equal(saved,"");
});


test("detects pagination controls inserted or replaced after the initial page load",()=>{
  const {context}=load();
  let controls=[];
  const document={querySelectorAll:()=>controls};
  const browser={currentURI:{spec:"https://example.test/page/1"},contentDocument:document};
  context.window.gBrowser={selectedTab:{linkedBrowser:browser}};
  assert.equal(vm.runInContext("findPaginationControl(1)",context),null);

  const lateNext=el({text:"Next",attrs:{href:"/page/2"},pagination:true});
  controls=[lateNext];
  assert.equal(vm.runInContext("findPaginationControl(1)",context),lateNext);

  const replacement=el({text:"Next",attrs:{href:"/page/3"},pagination:true});
  controls=[replacement];
  assert.equal(vm.runInContext("findPaginationControl(1)",context),replacement);
});


test("keeps page labels, URLs, hostnames, and error messages out of diagnostics",()=>{
  const {context}=load();
  context.Services.prefs.getBoolPref=()=>true;
  vm.runInContext("debugLog('candidate-scored',{label:'Private article title',target:'https://example.test/page?token=secret',host:'private.example',message:'sensitive page detail',tag:'A',score:95,threshold:70,accepted:true})",context);
  const diagnostics=vm.runInContext("getDiagnostics()",context);
  assert.equal(diagnostics.includes("Private article title"),false);
  assert.equal(diagnostics.includes("example.test"),false);
  assert.equal(diagnostics.includes("secret"),false);
  assert.equal(diagnostics.includes("sensitive page detail"),false);
  assert.equal(diagnostics.includes('"score":95'),true);
  assert.equal(diagnostics.includes('"accepted":true'),true);
});

test("records site-rule detection methods without copying control labels",()=>{
  const {context}=load();
  context.Services.prefs.getBoolPref=()=>true;
  vm.runInContext("debugLog('site-selector-selected',{method:'site-selector',label:'Private button text'})",context);
  const diagnostics=vm.runInContext("getDiagnostics()",context);
  assert.equal(diagnostics.includes("site-selector"),true);
  assert.equal(diagnostics.includes("Private button text"),false);
});


test("reports site-rule selector misses without exposing page data",()=>{
  const {context}=load();
  context.Services.prefs.getBoolPref=()=>true;
  context.Services.prefs.getStringPref=(name,fallback)=>name.endsWith("site-rules")?JSON.stringify({"private.example":{nextSelector:".missing-next"}}):fallback;
  const browser={currentURI:{spec:"https://private.example/article?token=secret"},contentDocument:{querySelector:()=>null,querySelectorAll:()=>[]}};
  context.window.gBrowser={selectedTab:{linkedBrowser:browser}};
  vm.runInContext("findPaginationControl(1)",context);
  const diagnostics=vm.runInContext("getDiagnostics()",context);
  assert.equal(diagnostics.includes("site-selector-not-found"),true);
  assert.equal(diagnostics.includes("no-match"),true);
  assert.equal(diagnostics.includes("private.example"),false);
  assert.equal(diagnostics.includes("secret"),false);
});


test("reports custom page-template validation failures without exposing destinations",()=>{
  const {context}=load();
  context.Services.prefs.getBoolPref=()=>true;
  context.Services.prefs.getStringPref=(name,fallback)=>name.endsWith("site-rules")?JSON.stringify({"private.example":{pageTemplate:"https://evil.example/page/{page}"}}):fallback;
  const result=vm.runInContext("getCustomPageTemplate('https://private.example/archive/page/2')",context);
  const diagnostics=vm.runInContext("getDiagnostics()",context);
  assert.equal(result,null);
  assert.equal(diagnostics.includes("custom-page-template-invalid"),true);
  assert.equal(diagnostics.includes("cross-origin"),true);
  assert.equal(diagnostics.includes("evil.example"),false);
  assert.equal(diagnostics.includes("private.example"),false);
});


test("reports malformed page-template placeholder counts without exposing URLs",()=>{
  const {context}=load();
  context.Services.prefs.getBoolPref=()=>true;
  context.Services.prefs.getStringPref=(name,fallback)=>name.endsWith("site-rules")?JSON.stringify({"private.example":{pageTemplate:"/archive/{page}/{page}"}}):fallback;
  assert.equal(vm.runInContext("getCustomPageTemplate('https://private.example/archive/page/2')",context),null);
  const diagnostics=vm.runInContext("getDiagnostics()",context);
  assert.equal(diagnostics.includes("custom-page-template-invalid"),true);
  assert.equal(diagnostics.includes("placeholder-count"),true);
  assert.equal(diagnostics.includes("private.example"),false);
});


test("previews setting and site-rule changes without exposing values or writing preferences",()=>{
  const {context}=load();
  const currentRules=JSON.stringify({"example.test":{action:"auto"},"old.example":{enabled:false}});
  context.Services.prefs.prefHasUserValue=()=>true;
  context.Services.prefs.getStringPref=(name,fallback)=>name.endsWith("site-rules")?currentRules:fallback;
  context.Services.prefs.getBoolPref=(_name,fallback)=>fallback;
  context.Services.prefs.getIntPref=(_name,fallback)=>fallback;
  let writes=0;
  context.Services.prefs.setStringPref=()=>{writes++};
  const payload=JSON.stringify({schemaVersion:1,settings:{
    "next-shortcut":"Ctrl+Alt+Right",
    "site-rules":JSON.stringify({"example.test":{action:"click"},"new.example":{enabled:true}}),
    "unknown":"ignored"
  }});
  const preview=vm.runInContext("previewSettings(payload)",Object.assign(context,{payload}));
  assert.equal(preview.success,true);
  assert.deepEqual(JSON.parse(JSON.stringify(preview.changed)),["next-shortcut","site-rules"]);
  assert.deepEqual(JSON.parse(JSON.stringify(preview.siteRules.added)),["new.example"]);
  assert.deepEqual(JSON.parse(JSON.stringify(preview.siteRules.changed)),["example.test"]);
  assert.deepEqual(JSON.parse(JSON.stringify(preview.siteRules.removed)),["old.example"]);
  assert.deepEqual(JSON.parse(JSON.stringify(preview.ignored)),["unknown"]);
  assert.equal(JSON.stringify(preview).includes("Ctrl+Alt+Right"),false);
  assert.equal(writes,0);
});

test("requires import confirmation and leaves preferences unchanged when cancelled",()=>{
  const {context}=load();
  let writes=0, promptText="";
  context.Services.prefs.prefHasUserValue=()=>true;
  context.Services.prefs.getStringPref=(_name,fallback)=>fallback;
  context.Services.prefs.setStringPref=()=>{writes++};
  context.Services.prompt.confirm=(_window,_title,message)=>{promptText=message;return false};
  const payload=JSON.stringify({schemaVersion:1,settings:{"next-shortcut":"Ctrl+Alt+Right"}});
  const result=vm.runInContext("importSettings(payload)",Object.assign(context,{payload}));
  assert.equal(result.success,false);
  assert.deepEqual(JSON.parse(JSON.stringify(result.rejected)),["cancelled"]);
  assert.equal(writes,0);
  assert.equal(promptText.includes("next-shortcut"),true);
  assert.equal(promptText.includes("Ctrl+Alt+Right"),false);
  assert.equal(promptText.includes("\n"),true);
});


test("toggles the current site's enabled rule without deleting its other settings",()=>{
  const {context}=load();
  let stored=JSON.stringify({"private.example":{nextSelector:"a.next",confidenceThreshold:90}});
  context.window.gBrowser={selectedTab:{linkedBrowser:{currentURI:{spec:"https://private.example/page/1"}}}};
  context.Services.prefs.getStringPref=(name,fallback)=>name.endsWith("site-rules")?stored:fallback;
  context.Services.prefs.setStringPref=(_name,value)=>{stored=value};
  context.Services.prefs.getBoolPref=()=>false;
  assert.equal(vm.runInContext("toggleCurrentSite()",context),true);
  let rules=JSON.parse(stored);
  assert.equal(rules["private.example"].enabled,false);
  assert.equal(rules["private.example"].nextSelector,"a.next");
  assert.equal(rules["private.example"].confidenceThreshold,90);

  assert.equal(vm.runInContext("toggleCurrentSite()",context),true);
  rules=JSON.parse(stored);
  assert.equal(rules["private.example"].enabled,true);
  assert.equal(rules["private.example"].nextSelector,"a.next");
});

test("creates an exact-host override when toggling a wildcard site rule",()=>{
  const {context}=load();
  let stored=JSON.stringify({"*.example.test":{enabled:false,nextSelector:"a.next"}});
  context.window.gBrowser={selectedTab:{linkedBrowser:{currentURI:{spec:"https://shop.example.test/page/1"}}}};
  context.Services.prefs.getStringPref=(name,fallback)=>name.endsWith("site-rules")?stored:fallback;
  context.Services.prefs.setStringPref=(_name,value)=>{stored=value};
  context.Services.prefs.getBoolPref=()=>false;
  assert.equal(vm.runInContext("toggleCurrentSite()",context),true);
  const rules=JSON.parse(stored);
  assert.equal(rules["*.example.test"].enabled,false);
  assert.equal(rules["shop.example.test"].enabled,true);
});

test("does not alter malformed site rules or globally disabled hosts",()=>{
  const {context}=load();
  let writes=0;
  context.window.gBrowser={selectedTab:{linkedBrowser:{currentURI:{spec:"https://private.example/page/1"}}}};
  context.Services.prefs.getStringPref=(name,fallback)=>name.endsWith("site-rules")?"{bad":fallback;
  context.Services.prefs.setStringPref=()=>{writes++};
  assert.equal(vm.runInContext("toggleCurrentSite()",context),false);
  context.Services.prefs.getStringPref=(name,fallback)=>name.endsWith("disabled-sites")?"private.example":fallback;
  assert.equal(vm.runInContext("toggleCurrentSite()",context),false);
  assert.equal(writes,0);
});


test("pauses and resumes only the selected tab",()=>{
  const {context}=load();
  context.Services.prefs.getBoolPref=()=>false;
  const firstTab={},secondTab={};
  context.window.gBrowser={selectedTab:firstTab};
  assert.equal(vm.runInContext("toggleCurrentTabPause()",context),true);
  assert.equal(vm.runInContext("isCurrentTabPaused()",context),true);
  context.window.gBrowser.selectedTab=secondTab;
  assert.equal(vm.runInContext("isCurrentTabPaused()",context),false);
  assert.equal(vm.runInContext("toggleCurrentTabPause()",context),true);
  assert.equal(vm.runInContext("isCurrentTabPaused()",context),true);
  context.window.gBrowser.selectedTab=firstTab;
  assert.equal(vm.runInContext("isCurrentTabPaused()",context),true);
  assert.equal(vm.runInContext("toggleCurrentTabPause()",context),false);
  assert.equal(vm.runInContext("isCurrentTabPaused()",context),false);
});

test("does not run pagination while the current tab is paused",()=>{
  const {context}=load();
  context.Services.prefs.getBoolPref=()=>false;
  const tab={};
  context.window.gBrowser={selectedTab:tab};
  let calls=0;
  context.jumpInternal=()=>{calls++};
  vm.runInContext("toggleCurrentTabPause(); jump(1);",context);
  assert.equal(calls,0);
});

test("binds the per-tab pause toggle to its configurable shortcut",()=>{
  const {context,listeners}=load();
  context.Services.prefs.getBoolPref=()=>false;
  const tab={};
  context.window.gBrowser={selectedTab:tab};
  let prevented=0;
  listeners.keydown({key:"x",altKey:true,shiftKey:true,ctrlKey:false,metaKey:false,target:{},repeat:false,isComposing:false,preventDefault(){prevented++},stopPropagation(){}});
  assert.equal(vm.runInContext("isCurrentTabPaused()",context),true);
  assert.equal(prevented,1);
});


test("creates an opt-in troubleshooting report with version and sanitized local diagnostics",()=>{
  const {context}=load();
  context.Services.appinfo={name:"Zen Browser",version:"1.99"};
  context.Services.prefs.getBoolPref=()=>true;
  vm.runInContext("debugLog('candidate-scored',{label:'Private page heading',target:'https://secret.example/page?token=abc',tag:'A',score:90,threshold:70,accepted:true})",context);
  const report=JSON.parse(vm.runInContext("createTroubleshootingReport()",context));
  assert.equal(report.product,"Zen Page Skip");
  assert.equal(report.version,"0.27.7");
  assert.deepEqual(JSON.parse(JSON.stringify(report.browser)),{name:"Zen Browser",version:"1.99"});
  assert.equal(report.diagnostics.length,1);
  assert.equal(report.privacy.pageContentIncluded,false);
  assert.equal(report.privacy.urlsIncluded,false);
  const serialized=JSON.stringify(report);
  assert.equal(serialized.includes("Private page heading"),false);
  assert.equal(serialized.includes("secret.example"),false);
  assert.equal(serialized.includes("token"),false);
  assert.equal(serialized.includes("abc"),false);
});

test("does not include diagnostic history in reports unless diagnostics are enabled",()=>{
  const {context}=load();
  context.Services.prefs.getBoolPref=()=>false;
  vm.runInContext("debugLog('candidate-scored',{score:90})",context);
  const report=JSON.parse(vm.runInContext("createTroubleshootingReport()",context));
  assert.equal(report.diagnosticsEnabled,false);
  assert.deepEqual(JSON.parse(JSON.stringify(report.diagnostics)),[]);
  assert.equal(report.message.includes("debug-mode"),true);
});


test("declares the new site and tab pause shortcuts in the Sine preferences metadata",()=>{
  const metadata=JSON.parse(fs.readFileSync(path.join(__dirname,"../preferences.json"),"utf8"));
  const entries=new Map(metadata.preferences.map(item=>[item.name,item]));
  assert.equal(entries.get("zen-page-skip.toggle-site-shortcut").defaultValue,"Alt+Shift+D");
  assert.equal(entries.get("zen-page-skip.toggle-tab-shortcut").defaultValue,"Alt+Shift+X");
});


test("documents intended host compatibility separately from live verification",()=>{
  const matrix=fs.readFileSync(path.join(__dirname,"../docs/COMPATIBILITY.md"),"utf8");
  const readme=fs.readFileSync(path.join(__dirname,"../README.md"),"utf8");
  assert.equal(matrix.includes("Zen Browser with Sine"),true);
  assert.equal(matrix.includes("Automated regression coverage"),true);
  assert.equal(matrix.includes("Live Zen/Sine verification"),true);
  assert.equal(matrix.includes("No minimum supported Zen Browser or Sine version"),true);
  assert.equal(readme.includes("docs/COMPATIBILITY.md"),true);
});


test("explains the exact rel-pagination destination without navigating",()=>{
  const {context}=load();
  const rel=el({text:"",attrs:{href:"../page/2?sort=recent#top",rel:"next"}});
  const document={querySelectorAll:(selector)=>selector==="link[rel]"?[rel]:[]};
  const browser={currentURI:{spec:"https://example.test/archive/page/1"},contentDocument:document,loadURI:()=>{}};
  context.window.gBrowser={selectedTab:{linkedBrowser:browser}};
  const result=vm.runInContext("explainPagination(1)",context);
  assert.equal(result.success,true);
  assert.equal(result.method,"document-rel");
  assert.equal(result.target,"https://example.test/archive/page/2?sort=recent#top");
  assert.equal(result.action,"navigate");
  assert.equal(browser.currentURI.spec,"https://example.test/archive/page/1");
});

test("explains a matched per-site selector and its exact destination",()=>{
  const {context}=load();
  const next=el({text:"Next",attrs:{href:"/chapter/2"},pagination:true});
  const document={querySelector:(selector)=>selector==="a.next"?next:null,querySelectorAll:()=>[next]};
  const browser={currentURI:{spec:"https://private.example/chapter/1"},contentDocument:document};
  context.window.gBrowser={selectedTab:{linkedBrowser:browser}};
  context.Services.prefs.getStringPref=(name,fallback)=>name.endsWith("site-rules")?JSON.stringify({"*.example":{nextSelector:"a.next",action:"auto",confidenceThreshold:85}}):fallback;
  const result=vm.runInContext("explainPagination(1)",context);
  assert.equal(result.success,true);
  assert.equal(result.method,"site-selector");
  assert.equal(result.target,"https://private.example/chapter/2");
  assert.equal(result.matchedRule.pattern,"*.example");
  assert.equal(result.matchedRule.selector,"a.next");
});

test("explainer reports disabled sites and invalid directions without side effects",()=>{
  const {context}=load();
  const browser={currentURI:{spec:"https://example.test/page/1"},contentDocument:{querySelectorAll:()=>[]}};
  context.window.gBrowser={selectedTab:{linkedBrowser:browser}};
  const invalid=vm.runInContext("explainPagination(0)",context);
  assert.equal(invalid.reason,"invalid-direction");
  context.Services.prefs.getStringPref=(name,fallback)=>name.endsWith("disabled-sites")?"example.test":fallback;
  const disabled=vm.runInContext("explainPagination(1)",context);
  assert.equal(disabled.reason,"site-disabled");
  assert.equal(browser.currentURI.spec,"https://example.test/page/1");
});


test("distributable script matches the ordered source modules",()=>{
  const sourceDirectory=path.join(__dirname,"../src");
  const modules=fs.readdirSync(sourceDirectory)
    .filter((name)=>/^\d{2}-.+\.js$/.test(name))
    .sort();
  assert.equal(modules.length,10);
  const generated=modules.map((name)=>fs.readFileSync(path.join(sourceDirectory,name),"utf8")).join("");
  const entryPoint=fs.readFileSync(path.join(__dirname,"../script.uc.js"),"utf8");
  assert.equal(entryPoint,generated);
});

test("reads and increments path-based pagination capture groups",()=>{
  const {context}=load();
  assert.equal(vm.runInContext("getPageNumberFromUrl('https://example.test/page/3')",context),3);
  assert.equal(vm.runInContext("getNumberedPageUrl('https://example.test/page/3',1)",context),"https://example.test/page/4");
});

test("accepts wildcard host rules in settings imports",()=>{
  const {context}=load();
  const rules=JSON.stringify({"*.example.test":{action:"click"}});
  assert.equal(vm.runInContext("validateImportedSiteRules(rules)",Object.assign(context,{rules})),true);
});

test("prefers exact host rules over wildcard rules deterministically",()=>{
  const {context}=load();
  context.Services.prefs.getStringPref=(name,fallback)=>name.endsWith("site-rules")
    ? JSON.stringify({"*.example.test":{action:"url"},"shop.example.test":{action:"click"}})
    : fallback;
  assert.equal(vm.runInContext("getSiteRule('https://shop.example.test/page/1').action",context),"click");
});

test("infinite-scroll overrides are direction-aware",()=>{
  const {context}=load();
  context.isInfiniteScrollPage=()=>true;
  context.hasExplicitPaginationContainer=()=>false;
  const rule={nextSelector:"a.next"};
  assert.equal(vm.runInContext("shouldSkipInfiniteScroll({},rule,1)",Object.assign(context,{rule})),false);
  assert.equal(vm.runInContext("shouldSkipInfiniteScroll({},rule,-1)",Object.assign(context,{rule})),true);
});

test("path pagination rejects zero and unsafe page values consistently (#47)",()=>{
  const {context}=load();
  assert.equal(vm.runInContext("getNumberedPageUrl('https://example.test/page/3',-1)",context),"https://example.test/page/2");
  assert.equal(vm.runInContext("getNumberedPageUrl('https://example.test/page/1',-1)",context),null);
  assert.equal(vm.runInContext("getSpecificPageUrl('https://example.test/page/3',5)",context),"https://example.test/page/5");
  assert.equal(vm.runInContext("getPageNumberFromUrl('https://example.test/page/0')",context),null);
  assert.equal(vm.runInContext("getNumberedPageUrl('https://example.test/page/0',1)",context),null);
  assert.equal(vm.runInContext("getPageNumberFromUrl('https://example.test/page/999999999999999999999')",context),null);
  assert.equal(vm.runInContext("getNumberedPageUrl('https://example.test/page/999999999999999999999',1)",context),null);
  assert.equal(vm.runInContext("getPageNumberFromUrl('https://example.test/?page=3')",context),3);
  assert.equal(vm.runInContext("getNumberedPageUrl('https://example.test/?page=3',1)",context),"https://example.test/?page=4");
});

test("wildcard site-rule imports round-trip and reject malformed forms (#48)",()=>{
  const {context}=load();
  context.document={createElement:()=>({matches:()=>true})};
  const valid=(rules)=>vm.runInContext("validateImportedSiteRules(value)",Object.assign(context,{value:JSON.stringify(rules)}));
  assert.equal(valid({"*.example.test":{action:"click",nextSelector:"a.next"}}),true);
  assert.equal(valid({"*.a.example.test":{enabled:true}}),true);
  assert.equal(valid({"*.EXAMPLE.TEST":{enabled:true}}),true);
  assert.equal(valid({"example.test":{enabled:true}}),true);
  for(const bad of ["*.","*example.test","**.example.test","foo.*.example.test","*.example..test","*.*.example.test","*.exa_mple.test","*.example.test.","-bad.example.test","bad-.example.test"]){
    assert.equal(valid({[bad]:{enabled:true}}),false,bad);
  }
  const stored=JSON.stringify({"*.example.test":{action:"click",nextSelector:"a.next"}});
  context.Services.prefs.getStringPref=(name,fallback)=>name.endsWith("site-rules")?stored:fallback;
  const snapshot=JSON.parse(vm.runInContext("exportSettings()",context));
  assert.equal(snapshot.settings["site-rules"],stored);
  assert.equal(vm.runInContext("validateImportedSiteRules(snapshot)",Object.assign(context,{snapshot:snapshot.settings["site-rules"]})),true);
  assert.equal(vm.runInContext("getSiteRule('https://a.b.example.test/page/1').action",context),"click");
});

test("site-rule precedence is insertion-order independent and canonical (#50)",()=>{
  const orders=[
    {"*.example.test":{action:"url"},"shop.example.test":{action:"click"}},
    {"shop.example.test":{action:"click"},"*.example.test":{action:"url"}}
  ];
  for(const rules of orders){
    const {context}=load();
    context.Services.prefs.getStringPref=(name,fallback)=>name.endsWith("site-rules")?JSON.stringify(rules):fallback;
    assert.equal(vm.runInContext("getSiteRule('https://shop.example.test/page/1').action",context),"click");
    assert.equal(vm.runInContext("getMatchedSiteRulePattern('https://shop.example.test/page/1')",context),"shop.example.test");
    assert.equal(vm.runInContext("getSiteRule('https://a.example.test/page/1').action",context),"url");
    assert.equal(vm.runInContext("getSiteRule('https://example.test/page/1')",context),null);
  }
  const {context}=load();
  context.Services.prefs.getStringPref=(name,fallback)=>name.endsWith("site-rules")
    ? JSON.stringify({"*.example.test":{action:"url"},"a.example.test":{action:"click"},"EXAMPLE.test.":{action:"click",nextSelector:"a.top"}})
    : fallback;
  assert.equal(vm.runInContext("getSiteRule('https://a.example.test/page/1').action",context),"click");
  assert.equal(vm.runInContext("getSiteRule('https://deep.sub.example.test/page/1').action",context),"url");
  assert.equal(vm.runInContext("getSiteRule('https://example.test/page/1').action",context),"click");
  assert.equal(vm.runInContext("getSiteRule('https://EXAMPLE.test./page/1').nextSelector",context),"a.top");
});

test("current-site toggle merges canonical duplicate keys without losing settings (#50)",()=>{
  const {context}=load();
  let stored=JSON.stringify({"example.test.":{nextSelector:"a.next",enabled:true}});
  context.window.gBrowser={selectedTab:{linkedBrowser:{currentURI:{spec:"https://example.test./page/1"}}}};
  context.Services.prefs.getStringPref=(name,fallback)=>name.endsWith("site-rules")?stored:fallback;
  context.Services.prefs.setStringPref=(_name,value)=>{stored=value};
  context.Services.prefs.getBoolPref=()=>false;
  assert.equal(vm.runInContext("toggleCurrentSite()",context),true);
  let rules=JSON.parse(stored);
  assert.deepEqual(Object.keys(rules),["example.test"]);
  assert.equal(rules["example.test"].enabled,false);
  assert.equal(rules["example.test"].nextSelector,"a.next");
  assert.equal(vm.runInContext("getSiteRule('https://example.test/page/1').enabled",context),false);
  assert.equal(vm.runInContext("toggleCurrentSite()",context),true);
  rules=JSON.parse(stored);
  assert.equal(rules["example.test"].enabled,true);
  assert.equal(rules["example.test"].nextSelector,"a.next");
});

test("unsafe and credential-bearing control destinations are never clicked (#49)",()=>{
  const unsafe=["mailto:next@example.test","tel:+12345","file:///etc/passwd","ftp://example.test/page/2","blob:https://example.test/123","javascript:alert(1)","java\tscript:alert(1)","data:text/html,unsafe","vbscript:msgbox","https://user:pass@example.test/page/2","//user:pass@example.test/page/2","http://user@example.test/page/2","https://[invalid"];
  for(const href of unsafe){
    let clicked=0;
    const control=el({text:"Next",attrs:{href},pagination:true});
    control.click=()=>{clicked++};
    const document={querySelector:()=>null,querySelectorAll:()=>[control]};
    const browser={currentURI:{spec:"https://example.test/article"},contentDocument:document};
    const {context}=load({gBrowser:{selectedTab:{linkedBrowser:browser}}});
    context.Services.prefs.getBoolPref=()=>false;
    assert.equal(vm.runInContext("isSafeNavigationControl(control)",Object.assign(context,{control})),false,href);
    vm.runInContext("jump(1)",context);
    assert.equal(clicked,0,href);
  }
  let clicked=0;
  const safe=el({text:"Next",attrs:{href:"/page/2"},pagination:true});
  safe.click=()=>{clicked++};
  const document={querySelector:()=>null,querySelectorAll:()=>[safe]};
  const browser={currentURI:{spec:"https://example.test/article"},contentDocument:document};
  const {context}=load({gBrowser:{selectedTab:{linkedBrowser:browser}}});
  context.Services.prefs.getBoolPref=()=>false;
  vm.runInContext("jump(1)",context);
  assert.equal(clicked,1);
});

test("same-document fragment controls still click and verify against their document (#49,#51)",()=>{
  const messages=[],callbacks=[];
  let clicked=0;
  const control=el({text:"Next",attrs:{href:"#page=2"},pagination:true});
  control.click=()=>{clicked++};
  const document={body:{innerText:"old page"},querySelector:()=>null,querySelectorAll:()=>[control]};
  const browser={currentURI:{spec:"https://example.test/archive#page=1"},contentDocument:document};
  const {context}=load({gBrowser:{selectedTab:{linkedBrowser:browser}}});
  context.Services.prefs.getBoolPref=()=>false;
  context.window.setTimeout=(fn)=>{callbacks.push(fn)};
  vm.runInContext("showToast = (message) => toastMessages.push(message)",Object.assign(context,{toastMessages:messages}));
  vm.runInContext("jump(1)",context);
  assert.equal(clicked,1);
  document.body.innerText="new page";
  while(callbacks.length) callbacks.shift()();
  assert.equal(messages.includes("Page content updated"),true);
});

test("pagination controls are not scanned or activated on internal pages (#49)",()=>{
  let queries=0,clicked=0;
  const button=el({tagName:"BUTTON",text:"Next",pagination:true});
  button.click=()=>{clicked++};
  const document={querySelector:()=>{queries++;return null},querySelectorAll:()=>{queries++;return [button]}};
  const browser={currentURI:{spec:"about:config"},contentDocument:document};
  const {context}=load({gBrowser:{selectedTab:{linkedBrowser:browser}}});
  context.Services.prefs.getBoolPref=()=>false;
  assert.equal(vm.runInContext("findPaginationControl(1)",context),null);
  assert.equal(queries,0);
  const explained=vm.runInContext("explainPagination(1)",context);
  assert.equal(explained.success,false);
  assert.equal(explained.reason,"unsupported-page");
  vm.runInContext("jump(1)",context);
  assert.equal(clicked,0);
  assert.equal(queries,0);
});

test("hash verification is bound to the originating tab and document (#51)",()=>{
  // Tab switch: switching away must not make verification inspect the new tab.
  {
    const messages=[],callbacks=[];
    const docA={body:{innerText:"alpha page"}};
    const browserA={contentWindow:{location:{hash:"#page=1"}},contentDocument:docA};
    const browserB={contentWindow:{location:{hash:"#other"}},contentDocument:{body:{innerText:"beta page"}}};
    const tabA={linkedBrowser:browserA},tabB={linkedBrowser:browserB};
    const {context}=load({gBrowser:{selectedTab:tabA}});
    context.window.setTimeout=(fn)=>{callbacks.push(fn)};
    vm.runInContext("showToast = (message) => toastMessages.push(message)",Object.assign(context,{toastMessages:messages}));
    vm.runInContext("navigateHashTarget(tab,'https://x.test/p#page=2','verify')",Object.assign(context,{tab:tabA}));
    context.window.gBrowser.selectedTab=tabB;
    docA.body.innerText="alpha page updated";
    while(callbacks.length) callbacks.shift()();
    assert.equal(messages.includes("Page content updated"),true);
    assert.equal(messages.includes("Fragment changed, but page content did not update"),false);
  }
  // Delayed update: unchanged first polls keep polling, later change is seen.
  {
    const messages=[],callbacks=[];
    const doc={body:{innerText:"before"}};
    const browser={contentWindow:{location:{hash:"#page=1"}},contentDocument:doc};
    const {context}=load({gBrowser:{selectedTab:{linkedBrowser:browser}}});
    context.window.setTimeout=(fn)=>{callbacks.push(fn)};
    vm.runInContext("showToast = (message) => toastMessages.push(message)",Object.assign(context,{toastMessages:messages}));
    vm.runInContext("navigateHashTarget(tab,'https://x.test/p#page=2','verify')",Object.assign(context,{tab:{linkedBrowser:browser}}));
    callbacks.shift()();
    callbacks.shift()();
    assert.equal(messages.includes("Page content updated"),false);
    doc.body.innerText="after delay";
    while(callbacks.length) callbacks.shift()();
    assert.equal(messages.includes("Page content updated"),true);
  }
});

test("hash verification is inconclusive when the tab or document is gone (#51)",()=>{
  for(const mutate of ["replaced","closed"]){
    const messages=[],callbacks=[];
    const doc={body:{innerText:"before"}};
    const browser={contentWindow:{location:{hash:"#page=1"}},contentDocument:doc};
    const tab={linkedBrowser:browser};
    const {context}=load({gBrowser:{selectedTab:tab}});
    context.window.setTimeout=(fn)=>{callbacks.push(fn)};
    vm.runInContext("showToast = (message) => toastMessages.push(message)",Object.assign(context,{toastMessages:messages}));
    vm.runInContext("navigateHashTarget(tab,'https://x.test/p#page=2','verify')",Object.assign(context,{tab}));
    if(mutate==="replaced") browser.contentDocument={body:{innerText:"replacement"}};
    else tab.linkedBrowser=undefined;
    while(callbacks.length) callbacks.shift()();
    assert.equal(messages.includes("Hash verification unavailable"),true,mutate);
    assert.equal(messages.includes("Page content updated"),false,mutate);
    assert.equal(messages.includes("Fragment changed, but page content did not update"),false,mutate);
  }
});

test("hash content signatures detect same-length changes beyond 4096 characters (#51)",()=>{
  const {context}=load();
  const before={body:{innerText:"a".repeat(5000)}};
  const after={body:{innerText:"a".repeat(4999)+"b"}};
  const same={body:{innerText:"a".repeat(5000)}};
  assert.notEqual(
    vm.runInContext("getPageContentSignature(before)",Object.assign(context,{before})),
    vm.runInContext("getPageContentSignature(after)",Object.assign(context,{after}))
  );
  assert.equal(
    vm.runInContext("getPageContentSignature(before)",Object.assign(context,{before})),
    vm.runInContext("getPageContentSignature(same)",Object.assign(context,{same}))
  );
});

test("stale async native toast responses never replace newer feedback (#52)",async()=>{
  const makeRig=()=>{
    const label={textContent:"",removeAttribute(){}};
    const toast={_messageId:"zen-page-skip-toast",querySelector:()=>label};
    const container={children:[toast]};
    const pendings=[];
    let fallbacks=0;
    const box={PRIORITY_INFO_MEDIUM:1,getNotificationWithValue:()=>null,appendNotification:()=>{fallbacks++;return {close(){}}}};
    const {context}=load({gBrowser:{getNotificationBox:()=>box}});
    context.document={getElementById:()=>container};
    context.window.gZenUIManager={showToast:()=>{let resolve,reject;const promise=new Promise((res,rej)=>{resolve=res;reject=rej});pendings.push({resolve,reject});return promise}};
    context.Services.prefs.getBoolPref=()=>true;
    context.Services.prefs.getIntPref=()=>1800;
    return {context,label,pendings,fallbackCount:()=>fallbacks};
  };
  const flush=async()=>{await Promise.resolve();await Promise.resolve();await Promise.resolve()};
  {
    const rig=makeRig();
    vm.runInContext("showToast('A')",rig.context);
    vm.runInContext("showToast('B')",rig.context);
    assert.equal(rig.label.textContent,"B");
    rig.pendings[1].resolve();
    await flush();
    rig.pendings[0].resolve();
    await flush();
    assert.equal(rig.label.textContent,"B");
    assert.equal(rig.fallbackCount(),0);
  }
  {
    const rig=makeRig();
    vm.runInContext("showToast('A')",rig.context);
    vm.runInContext("showToast('B')",rig.context);
    rig.pendings[1].resolve();
    await flush();
    rig.pendings[0].reject(Error("late failure"));
    await flush();
    assert.equal(rig.label.textContent,"B");
    assert.equal(rig.fallbackCount(),0);
  }
  {
    const rig=makeRig();
    vm.runInContext("showToast('current')",rig.context);
    rig.pendings[0].reject(Error("host failure"));
    await flush();
    assert.equal(rig.fallbackCount(),1);
  }
});

test("pending native toasts are ignored after window unload (#52)",async()=>{
  const label={textContent:"",removeAttribute(){}};
  const toast={_messageId:"zen-page-skip-toast",querySelector:()=>label};
  const container={children:[toast]};
  const unloads=[];
  let rejectPending=null,fallbacks=0;
  const box={PRIORITY_INFO_MEDIUM:1,getNotificationWithValue:()=>null,appendNotification:()=>{fallbacks++;return {close(){}}}};
  const {context}=load({
    addEventListener:(name,callback)=>{if(name==="unload")unloads.push(callback)},
    removeEventListener:()=>{},
    gBrowser:{getNotificationBox:()=>box}
  });
  context.document={getElementById:()=>container};
  context.window.gZenUIManager={showToast:()=>new Promise((_resolve,reject)=>{rejectPending=reject})};
  context.Services.prefs.getBoolPref=()=>true;
  context.Services.prefs.getIntPref=()=>1800;
  vm.runInContext("showToast('pending')",context);
  for(const callback of unloads) callback();
  rejectPending(Error("late failure"));
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(fallbacks,0);
});

test("infinite-scroll safeguards recognize pagination containers consistently (#53)",()=>{
  const makeDoc=({feed,explicit})=>({querySelector:(selector)=>{
    if(selector.includes('[role="feed"]')) return feed?{}:null;
    if(selector.includes("pagination")||selector.includes("pager")) return explicit?{}:null;
    return null;
  }});
  const {context}=load();
  const cases=[
    vm.runInContext("shouldSkipInfiniteScroll(document,null,1)",Object.assign(context,{document:makeDoc({feed:true,explicit:true})})),
    vm.runInContext("shouldSkipInfiniteScroll(document,null,-1)",Object.assign(context,{document:makeDoc({feed:true,explicit:true})})),
    vm.runInContext("shouldSkipInfiniteScroll(document,null,1)",Object.assign(context,{document:makeDoc({feed:true,explicit:false})}))
  ];
  assert.deepEqual(cases,[false,false,true]);
  const prevOnly={previousSelector:"a.prev"};
  assert.equal(vm.runInContext("shouldSkipInfiniteScroll(document,rule,1)",Object.assign(context,{document:makeDoc({feed:true,explicit:false}),rule:prevOnly})),true);
  assert.equal(vm.runInContext("shouldSkipInfiniteScroll(document,rule,-1)",Object.assign(context,{document:makeDoc({feed:true,explicit:false}),rule:prevOnly})),false);
  assert.equal(vm.runInContext("shouldSkipInfiniteScroll(document,rule,-1)",Object.assign(context,{document:makeDoc({feed:true,explicit:false}),rule:{infiniteScroll:"allow"}})),false);
  const upper={closest:(selector)=>selector.includes('[class*="pagination" i]')?{}:null};
  assert.equal(vm.runInContext("isInPaginationContext(upper)",Object.assign(context,{upper})),true);
});

test("per-site action mode is authoritative over rel links in execution and inspector (#54)",()=>{
  const makeRig=(action,{withRel,withControl})=>{
    let clicked=0,loaded=null;
    const relLink={tagName:"LINK",getAttribute:(name)=>({rel:"next",href:"/page/2"})[name]??null,hasAttribute:()=>false,classList:{contains:()=>false},getClientRects:()=>[]};
    const control=el({text:"Next",attrs:{href:"/chapter/2"},pagination:true});
    control.click=()=>{clicked++};
    const document={
      querySelector:()=>null,
      querySelectorAll:(selector)=>selector==="link[rel]"?(withRel?[relLink]:[]):(withControl?[control]:[])
    };
    const browser={currentURI:{spec:"https://example.test/article"},contentDocument:document,loadURI:(uri)=>{loaded=uri}};
    const {context}=load({gBrowser:{selectedTab:{linkedBrowser:browser}}});
    context.Services.prefs.getBoolPref=()=>false;
    context.Services.prefs.getStringPref=(name,fallback)=>name.endsWith("site-rules")
      ? JSON.stringify({"example.test":{action}})
      : fallback;
    return {context,clickedCount:()=>clicked,loaded:()=>loaded};
  };
  const rows=[
    {action:"click",withRel:true,withControl:true,method:"automatic-control",clicked:1,loaded:null},
    {action:"click",withRel:true,withControl:false,method:null,clicked:0,loaded:null},
    {action:"click",withRel:false,withControl:true,method:"automatic-control",clicked:1,loaded:null},
    {action:"url",withRel:true,withControl:true,method:"document-rel",clicked:0,loaded:"https://example.test/page/2"},
    {action:"url",withRel:false,withControl:true,method:null,clicked:0,loaded:null},
    {action:"auto",withRel:true,withControl:true,method:"document-rel",clicked:0,loaded:"https://example.test/page/2"},
    {action:"auto",withRel:false,withControl:true,method:"automatic-control",clicked:1,loaded:null}
  ];
  for(const row of rows){
    const rig=makeRig(row.action,row);
    const explained=vm.runInContext("explainPagination(1)",rig.context);
    if(row.method){
      assert.equal(explained.success,true,JSON.stringify(row));
      assert.equal(explained.method,row.method,JSON.stringify(row));
    }else{
      assert.equal(explained.success,false,JSON.stringify(row));
    }
    vm.runInContext("jump(1)",rig.context);
    assert.equal(rig.clickedCount(),row.clicked,JSON.stringify(row));
    assert.equal(rig.loaded(),row.loaded,JSON.stringify(row));
  }
});

test("inspector honors hash restrictions for rel, control, and numbered paths (#55)",()=>{
  const makeRig=(kind)=>{
    let clicked=0,loaded=null;
    const browser={currentURI:{spec:"https://example.test/archive#page=1"},contentDocument:null,contentWindow:{location:{hash:"#page=1"}},loadURI:(uri)=>{loaded=uri}};
    let document;
    if(kind==="rel"){
      const relLink={tagName:"LINK",getAttribute:(name)=>({rel:"next",href:"#page=2"})[name]??null,hasAttribute:()=>false,classList:{contains:()=>false},getClientRects:()=>[]};
      document={querySelector:()=>null,querySelectorAll:(sel)=>sel==="link[rel]"?[relLink]:[]};
    }else if(kind==="control"){
      const control=el({text:"Next",attrs:{href:"#page=2"},pagination:true});
      control.click=()=>{clicked++};
      document={body:{innerText:"page"},querySelector:()=>null,querySelectorAll:()=>[control]};
    }else{
      document={querySelector:()=>null,querySelectorAll:()=>[]};
    }
    browser.contentDocument=document;
    const {context}=load({gBrowser:{selectedTab:{linkedBrowser:browser}}});
    context.Services.prefs.getBoolPref=()=>false;
    context.Services.prefs.getStringPref=(name,fallback)=>name.endsWith("site-rules")
      ? JSON.stringify({"example.test":{hashMode:"disable"}})
      : fallback;
    return {context,browser,clickedCount:()=>clicked,loaded:()=>loaded};
  };
  for(const kind of ["rel","control","numbered"]){
    const rig=makeRig(kind);
    const explained=vm.runInContext("explainPagination(1)",rig.context);
    assert.equal(explained.success,false,kind);
    assert.equal(explained.reason,"hash-pagination-disabled",kind);
    vm.runInContext("jump(1)",rig.context);
    assert.equal(rig.clickedCount(),0,kind);
    assert.equal(rig.loaded(),null,kind);
    assert.equal(rig.browser.contentWindow.location.hash,"#page=1",kind);
  }
});

test("inspector does not report success for self, paused, or unsafe targets (#55)",()=>{
  {
    let clicked=0;
    const control=el({text:"Next",attrs:{href:"https://example.test/page/1"},pagination:true});
    control.click=()=>{clicked++};
    const document={querySelector:()=>null,querySelectorAll:()=>[control]};
    const browser={currentURI:{spec:"https://example.test/page/1"},contentDocument:document};
    const {context}=load({gBrowser:{selectedTab:{linkedBrowser:browser}}});
    context.Services.prefs.getBoolPref=()=>false;
    const explained=vm.runInContext("explainPagination(1)",context);
    assert.equal(explained.success,false);
    assert.equal(explained.reason,"self-navigation");
    vm.runInContext("jump(1)",context);
    assert.equal(clicked,0);
  }
  {
    let clicked=0;
    const control=el({text:"Next",attrs:{href:"/page/2"},pagination:true});
    control.click=()=>{clicked++};
    const document={querySelector:()=>null,querySelectorAll:()=>[control]};
    const browser={currentURI:{spec:"https://example.test/page/1"},contentDocument:document};
    const {context}=load({gBrowser:{selectedTab:{linkedBrowser:browser}}});
    context.Services.prefs.getBoolPref=()=>false;
    vm.runInContext("toggleCurrentTabPause()",context);
    const explained=vm.runInContext("explainPagination(1)",context);
    assert.equal(explained.success,false);
    assert.equal(explained.reason,"tab-paused");
    vm.runInContext("jump(1)",context);
    assert.equal(clicked,0);
  }
  for(const href of ["https://user:pass@example.test/page/2","javascript:alert(1)","mailto:next@example.test"]){
    let clicked=0;
    const control=el({text:"Next",attrs:{href},pagination:true});
    control.click=()=>{clicked++};
    const document={querySelector:()=>null,querySelectorAll:()=>[control]};
    const browser={currentURI:{spec:"https://example.test/article"},contentDocument:document};
    const {context}=load({gBrowser:{selectedTab:{linkedBrowser:browser}}});
    context.Services.prefs.getBoolPref=()=>false;
    const explained=vm.runInContext("explainPagination(1)",context);
    assert.equal(explained.success,false,href);
    vm.runInContext("jump(1)",context);
    assert.equal(clicked,0,href);
  }
});

test("editable ancestry, hidden contexts, and contenteditable islands gate shortcuts (#56)",()=>{
  const editableTarget=(value)=>({tagName:"SPAN",closest:(selector)=>selector==="[contenteditable]"?{getAttribute:()=>value}:null});
  const plainTarget={tagName:"SPAN",closest:()=>null};
  const inputTarget={tagName:"INPUT",closest:()=>null};
  const hiddenTarget={tagName:"SPAN",closest:(selector)=>selector.includes("aria-hidden")?{}:null};
  const inertTarget={tagName:"SPAN",closest:(selector)=>selector.includes("[inert]")?{}:null};
  const {context}=load();
  const result=vm.runInContext("({island:isEditable(a),editable:isEditable(b),empty:isEditable(c),plain:isEditable(d),input:isEditable(e),hidden:isInHiddenContext(f),inert:isInHiddenContext(g),plainHidden:isInHiddenContext(d)})",
    Object.assign(context,{a:editableTarget("false"),b:editableTarget("true"),c:editableTarget(""),d:plainTarget,e:inputTarget,f:hiddenTarget,g:inertTarget}));
  assert.deepEqual(JSON.parse(JSON.stringify(result)),{island:false,editable:true,empty:true,plain:false,input:true,hidden:true,inert:true,plainHidden:false});

  const runsShortcut=(target)=>{
    const tab={};
    const {context:ctx,listeners}=load({gBrowser:{selectedTab:tab}});
    ctx.Services.prefs.getBoolPref=()=>false;
    let prevented=0;
    listeners.keydown({key:"x",altKey:true,shiftKey:true,ctrlKey:false,metaKey:false,target,repeat:false,isComposing:false,preventDefault(){prevented++},stopPropagation(){}});
    return {paused:vm.runInContext("isCurrentTabPaused()",ctx),prevented};
  };
  assert.deepEqual(runsShortcut(plainTarget),{paused:true,prevented:1});
  assert.deepEqual(runsShortcut(editableTarget("false")),{paused:true,prevented:1});
  assert.deepEqual(runsShortcut(editableTarget("true")),{paused:false,prevented:0});
  assert.deepEqual(runsShortcut(hiddenTarget),{paused:false,prevented:0});
  assert.deepEqual(runsShortcut(inertTarget),{paused:false,prevented:0});
});

test("cooldown and repeat keydowns are consumed consistently without re-triggering (#56)",()=>{
  const jumpCalls=[];
  const {context,listeners}=load();
  vm.runInContext("jump = (direction) => jumpCalls.push(direction)",Object.assign(context,{jumpCalls}));
  const send=(overrides)=>{
    let prevented=0;
    listeners.keydown({key:"]",altKey:true,ctrlKey:false,metaKey:false,shiftKey:false,target:{},repeat:false,isComposing:false,...overrides,preventDefault(){prevented++},stopPropagation(){}});
    return prevented;
  };
  assert.equal(send({}),1);
  assert.deepEqual(jumpCalls,[1]);
  assert.equal(send({}),1);
  assert.deepEqual(jumpCalls,[1]);
  assert.equal(send({repeat:true}),1);
  assert.deepEqual(jumpCalls,[1]);
  assert.equal(send({isComposing:true}),0);
  assert.equal(send({keyCode:229}),0);
  assert.deepEqual(jumpCalls,[1]);
});

test("shortcut key names are validated while layout-aware matching is preserved (#56)",()=>{
  const {context}=load();
  const invalid=["Alt+Foobar","Alt+Unknown","Alt+F25","Alt+Dead","Alt+Shift","Ctrl+Unknown+X"];
  for(const shortcut of invalid){
    assert.equal(vm.runInContext("parseShortcut(shortcut)",Object.assign(context,{shortcut})),null,shortcut);
  }
  assert.equal(vm.runInContext("parseShortcut('Alt+F5').key",context),"f5");
  assert.equal(vm.runInContext("parseShortcut('Alt+PageDown').key",context),"pagedown");
  assert.equal(vm.runInContext("parseShortcut('Alt+,').key",context),",");
  assert.equal(vm.runInContext("parseShortcut('Ctrl+Alt+Right').key",context),"arrowright");
  assert.equal(vm.runInContext("validateImportedSetting('next-shortcut','Alt+Foobar',SETTINGS_SCHEMA['next-shortcut']).valid",context),false);
  assert.equal(vm.runInContext("validateImportedSetting('next-shortcut','Alt+F5',SETTINGS_SCHEMA['next-shortcut']).valid",context),true);
  context.Services.prefs.getStringPref=(name,fallback)=>name.endsWith("next-shortcut")?"Alt+Foobar":fallback;
  assert.equal(vm.runInContext("getShortcutWarnings().some((w)=>w.includes('Invalid next-page'))",context),true);
  const matchesResult=vm.runInContext("({byKey:matches({key:'p',code:'KeyA',altKey:true,ctrlKey:false,metaKey:false,shiftKey:false},'Alt+P'),byCodeOnly:matches({key:'a',code:'KeyP',altKey:true,ctrlKey:false,metaKey:false,shiftKey:false},'Alt+P'),bracket:matches({key:'}',code:'BracketRight',altKey:true,ctrlKey:false,metaKey:false,shiftKey:false},'Alt+]'),space:matches({key:'Spacebar',code:'Space',altKey:true,ctrlKey:false,metaKey:false,shiftKey:false},'Alt+Space')})",context);
  assert.deepEqual(JSON.parse(JSON.stringify(matchesResult)),{byKey:true,byCodeOnly:false,bracket:true,space:true});
});

test("hidden or inert pagination controls are rejected as unsafe (#56)",()=>{
  const {context}=load();
  const visible=el({attrs:{href:"/page/2"},pagination:true});
  visible.ownerDocument={defaultView:{getComputedStyle:()=>({visibility:"visible",display:"block"})}};
  const invisible=el({attrs:{href:"/page/2"},pagination:true});
  invisible.ownerDocument={defaultView:{getComputedStyle:()=>({visibility:"hidden",display:"block"})}};
  const inert=el({attrs:{href:"/page/2"},pagination:true});
  const inertClosest=inert.closest;
  inert.closest=(selector)=>selector.includes("[inert]")?{}:inertClosest(selector);
  const aria=el({attrs:{href:"/page/2"},pagination:true});
  const ariaClosest=aria.closest;
  aria.closest=(selector)=>selector.includes("aria-hidden")?{}:ariaClosest(selector);
  const result=vm.runInContext("({visible:isSafeNavigationControl(visible),invisible:isSafeNavigationControl(invisible),inert:isSafeNavigationControl(inert),aria:isSafeNavigationControl(aria)})",
    Object.assign(context,{visible,invisible,inert,aria}));
  assert.deepEqual(JSON.parse(JSON.stringify(result)),{visible:true,invisible:false,inert:false,aria:false});
});

test("keyboard listener is removed on window unload (#56)",()=>{
  const registry={keydown:[],unload:[]};
  const tab={};
  const {context}=load({
    addEventListener:(name,callback)=>{(registry[name]??=[]).push(callback)},
    removeEventListener:(name,callback)=>{registry[name]=(registry[name]||[]).filter((item)=>item!==callback)},
    gBrowser:{selectedTab:tab}
  });
  context.Services.prefs.getBoolPref=()=>false;
  const dispatch=(event)=>{
    for(const callback of [...registry.keydown]) callback(event);
  };
  const event={key:"x",altKey:true,shiftKey:true,ctrlKey:false,metaKey:false,target:{},repeat:false,isComposing:false,preventDefault(){this._prevented=(this._prevented||0)+1},stopPropagation(){}};
  dispatch(event);
  assert.equal(vm.runInContext("isCurrentTabPaused()",context),true);
  assert.equal(event._prevented,1);
  for(const callback of [...registry.unload]) callback();
  assert.equal(registry.keydown.length,0);
  dispatch({...event,_prevented:0});
  assert.equal(vm.runInContext("isCurrentTabPaused()",context),true);
});

test("settings imports reject duplicate JSON keys at every level (#44)",()=>{
  const {context}=load();
  context.document={createElement:()=>({matches:()=>true})};
  context.Services.prefs.getBoolPref=()=>false;
  const preview=(payload)=>vm.runInContext("previewSettings(payload)",Object.assign(context,{payload}));
  assert.equal(preview('{"schemaVersion":1,"schemaVersion":1,"settings":{}}').success,false);
  assert.deepEqual(JSON.parse(JSON.stringify(preview('{"schemaVersion":1,"schemaVersion":1,"settings":{}}').rejected)),["duplicate-keys"]);
  assert.equal(preview('{"schemaVersion":1,"settings":{"next-shortcut":"Alt+]","next-shortcut":"Alt+P"}}').success,false);
  assert.equal(preview('{"schemaVersion":1,"settings":{"next-shortcut":"Alt+]","\\u006eext-shortcut":"Alt+P"}}').success,false);
  assert.equal(preview('{"schemaVersion":1,"settings":{"next-shortcut":"Alt+]","meta":{"next-shortcut":"Alt+P"}}}').success,true);
  assert.equal(preview('{"schemaVersion":1,"settings":{"next-words":"}{\\"next-shortcut\\":"}}').success,true);
  assert.equal(vm.runInContext("validateImportedSiteRules(value)",Object.assign(context,{value:'{"example.test":{"action":"url"},"example.test":{"action":"click"}}'})),false);
  assert.equal(vm.runInContext("validateImportedSiteRules(value)",Object.assign(context,{value:'{"example.test":{"action":"url","action":"click"}}'})),false);
  assert.equal(vm.runInContext("hasDuplicateJsonKeys('{\"a\":{\"a\":1}}')",context),false);
  assert.equal(vm.runInContext("hasDuplicateJsonKeys('{\"a\":1,\"a\":2}')",context),true);
  let writes=0;
  context.Services.prefs.setStringPref=()=>{writes++};
  context.Services.prompt.confirm=()=>true;
  const imported=vm.runInContext("importSettings(payload)",Object.assign(context,{payload:'{"schemaVersion":1,"settings":{"next-shortcut":"Alt+]","next-shortcut":"Alt+P"}}'}));
  assert.equal(imported.success,false);
  assert.equal(writes,0);
});

test("inspector reports navigation-unavailable when browser APIs are missing (#55)",()=>{
  const rel={tagName:"LINK",getAttribute:(n)=>({rel:"next",href:"/page/2"})[n]??null,hasAttribute:()=>false,classList:{contains:()=>false},getClientRects:()=>[]};
  const document={baseURI:"https://example.test/page/1",querySelector:()=>null,querySelectorAll:(s)=>s==="link[rel]"?[rel]:[]};
  const browser={currentURI:{spec:"https://example.test/page/1"},contentDocument:document};
  const {context}=load({gBrowser:{selectedTab:{linkedBrowser:browser}}});
  context.Services.prefs.getBoolPref=()=>false;
  const explained=vm.runInContext("explainPagination(1)",context);
  assert.equal(explained.success,false);
  assert.equal(explained.reason,"navigation-unavailable");
  assert.equal(explained.method,"document-rel");
  browser.loadURI=()=>{};
  assert.equal(vm.runInContext("explainPagination(1)",context).success,true);
});

test("numbered pagination respects the generated page cap and direction guard",()=>{
  const {context}=load();
  assert.equal(vm.runInContext("getNumberedPageUrl('https://x.test/?page=1000000',1)",context),null);
  assert.equal(vm.runInContext("getNumberedPageUrl('https://x.test/?page=1000000',-1)",context),"https://x.test/?page=999999");
  assert.equal(vm.runInContext("getNumberedPageUrl('https://x.test/page/1000000',1)",context),null);
  let loaded=null;
  const browser={currentURI:{spec:"https://example.test/page/2"},contentDocument:{querySelectorAll:()=>[]},loadURI:(uri)=>{loaded=uri}};
  const rig=load({gBrowser:{selectedTab:{linkedBrowser:browser}}});
  rig.context.Services.prefs.getBoolPref=()=>false;
  vm.runInContext("jump(2)",rig.context);
  vm.runInContext("jump(0)",rig.context);
  assert.equal(loaded,null);
  vm.runInContext("jump(1)",rig.context);
  assert.equal(loaded,"https://example.test/page/3");
});

test("credential-bearing custom templates and observed links cannot validate fallbacks",()=>{
  const {context}=load();
  context.Services.prefs.getStringPref=(name,fallback)=>name.endsWith("site-rules")
    ? JSON.stringify({"example.test":{pageTemplate:"https://user:pass@example.test/archive/{page}"}})
    : fallback;
  assert.equal(vm.runInContext("getCustomPageTemplate('https://user:pass@example.test/archive/2')",context),null);
  assert.equal(vm.runInContext("getCustomPageUrl('https://user:pass@example.test/archive/2',3)",context),null);
  assert.equal(vm.runInContext("validateImportedSiteRules(value)",Object.assign(context,{value:JSON.stringify({"example.test":{pageTemplate:"https://user:pass@example.test/archive/{page}"}})})),false);
  const document={querySelectorAll:()=>[ {href:"https://user:pass@example.test/?page=3",getAttribute:()=>"https://user:pass@example.test/?page=3"} ]};
  const result=vm.runInContext("validateNumberedFallback('https://example.test/?page=2','https://example.test/?page=3',document)",Object.assign(context,{document}));
  assert.equal(result.valid,true);
  assert.equal(result.reason,"no-observed-page-links");
});

test("infinite-scroll and excluded-widget selectors are case-insensitive (#53,#40)",()=>{
  const {context}=load();
  const feedDoc={querySelector:(selector)=>selector.includes('[class*="infinite-scroll" i]')?{}:null};
  assert.equal(vm.runInContext("isInfiniteScrollPage(doc)",Object.assign(context,{doc:feedDoc})),true);
  const upper={closest:(selector)=>selector.includes('[class*="carousel" i]')?{}:null};
  assert.equal(vm.runInContext("isInExcludedWidgetContext(upper)",Object.assign(context,{upper})),true);
});

test("punctuation shortcut names are accepted and match by character (#56)",()=>{
  const {context}=load();
  assert.equal(vm.runInContext("parseShortcut('Alt+Plus').key",context),"+");
  assert.equal(vm.runInContext("parseShortcut('Alt+Comma').key",context),",");
  assert.equal(vm.runInContext("parseShortcut('Alt+BracketRight').key",context),"]");
  assert.equal(vm.runInContext("parseShortcut('Alt+Semicolon').key",context),";");
  const result=vm.runInContext("({plus:matches({key:'+',code:'Equal',altKey:true,ctrlKey:false,metaKey:false,shiftKey:false},'Alt+Plus'),comma:matches({key:',',code:'Comma',altKey:true,ctrlKey:false,metaKey:false,shiftKey:false},'Alt+Comma')})",context);
  assert.deepEqual(JSON.parse(JSON.stringify(result)),{plus:true,comma:true});
});

test("imports reject canonical-duplicate host rules and precedence is locale-independent (#50)",()=>{
  const {context}=load();
  const valid=(rules)=>vm.runInContext("validateImportedSiteRules(value)",Object.assign(context,{value:JSON.stringify(rules)}));
  assert.equal(valid({"EXAMPLE.test":{action:"click"},"example.test":{action:"url"}}),false);
  assert.equal(valid({"*.EXAMPLE.test":{action:"click"},"*.example.test":{action:"url"}}),false);
  assert.equal(valid({"EXAMPLE.test":{action:"click"},"*.example.test":{action:"url"}}),true);
  assert.equal(valid({"example.test":{action:"click"},"other.test":{action:"url"}}),true);
  const orders=[
    {"EXAMPLE.test":{action:"click"},"example.test":{action:"url"}},
    {"example.test":{action:"url"},"EXAMPLE.test":{action:"click"}}
  ];
  for(const rules of orders){
    const rig=load();
    rig.context.Services.prefs.getStringPref=(name,fallback)=>name.endsWith("site-rules")?JSON.stringify(rules):fallback;
    assert.equal(vm.runInContext("getSiteRule('https://example.test/').action",rig.context),"click");
    assert.equal(vm.runInContext("getMatchedSiteRulePattern('https://example.test/')",rig.context),"EXAMPLE.test");
  }
});

test("head rel pagination links are not rejected by computed display:none (#35)",()=>{
  const {context}=load();
  const link={
    tagName:"LINK",
    getAttribute:(name)=>({rel:"next",href:"https://jav.guru/page/2/"})[name]??null,
    hasAttribute:()=>false,classList:{contains:()=>false},closest:()=>null,
    getClientRects:()=>[],
    ownerDocument:{defaultView:{getComputedStyle:()=>({display:"none",visibility:"visible"})}}
  };
  const document={baseURI:"https://jav.guru/",querySelectorAll:()=>[link]};
  const anchor=el({attrs:{href:"/page/2/"},pagination:true});
  anchor.ownerDocument={defaultView:{getComputedStyle:()=>({display:"none",visibility:"visible"})}};
  const result=vm.runInContext("({linkDisabled:isDisabled(link),anchorDisabled:isDisabled(anchor),rel:findRelPaginationUrl(1,document,'https://jav.guru/')})",Object.assign(context,{link,anchor,document}));
  assert.equal(result.linkDisabled,false);
  assert.equal(result.anchorDisabled,true);
  assert.equal(result.rel,"https://jav.guru/page/2/");
});

test("jav.guru-style paging navigation resolves through the head rel link",()=>{
  let loaded=null;
  const link={
    tagName:"LINK",
    getAttribute:(name)=>({rel:"next",href:"https://jav.guru/page/2/"})[name]??null,
    hasAttribute:()=>false,classList:{contains:()=>false},closest:()=>null,
    getClientRects:()=>[],
    ownerDocument:{defaultView:{getComputedStyle:()=>({display:"none",visibility:"visible"})}}
  };
  const next=el({text:"Next →",attrs:{href:"/page/2/"}});
  next.className="next page-numbers";
  const older=el({text:"Older posts",attrs:{href:"/page/2/"}});
  const document={
    baseURI:"https://jav.guru/",
    querySelector:()=>null,
    querySelectorAll:(selector)=>selector==="link[rel]"?[link]:[older,next]
  };
  const browser={currentURI:{spec:"https://jav.guru/"},contentDocument:document,loadURI:(uri)=>{loaded=uri}};
  const {context}=load({gBrowser:{selectedTab:{linkedBrowser:browser}}});
  context.Services.prefs.getBoolPref=()=>false;
  const explained=vm.runInContext("explainPagination(1)",context);
  assert.equal(explained.success,true);
  assert.equal(explained.method,"document-rel");
  assert.equal(explained.target,"https://jav.guru/page/2/");
  vm.runInContext("jump(1)",context);
  assert.equal(loaded,"https://jav.guru/page/2/");
});

test("paging containers and arrow-suffixed labels are recognized (#35,#40)",()=>{
  const {context}=load();
  const pagingEl={closest:(selector)=>selector.includes('[class*="paging" i]')?{}:null};
  assert.equal(vm.runInContext("isInPaginationContext(pagingEl)",Object.assign(context,{pagingEl})),true);
  const control=el({text:"Next →",attrs:{href:"/page/2/"}});
  control.className="next page-numbers";
  const document={querySelector:()=>null,querySelectorAll:()=>[control]};
  const browser={currentURI:{spec:"https://jav.guru/"},contentDocument:document};
  const rig=load({gBrowser:{selectedTab:{linkedBrowser:browser}}});
  assert.equal(vm.runInContext("findPaginationControl(1)",rig.context),control);
  const prev=el({text:"← Previous",attrs:{href:"/page/1/"}});
  prev.className="prev page-numbers";
  const prevDoc={querySelector:()=>null,querySelectorAll:()=>[prev]};
  const prevBrowser={currentURI:{spec:"https://jav.guru/page/2/"},contentDocument:prevDoc};
  const prevRig=load({gBrowser:{selectedTab:{linkedBrowser:prevBrowser}}});
  assert.equal(vm.runInContext("findPaginationControl(-1)",prevRig.context),prev);
});

test("forum-style /page-2 URLs paginate by number",()=>{
  const {context}=load();
  assert.equal(vm.runInContext("getPageNumberFromUrl('https://forum.example/threads/topic.42/page-3')",context),3);
  assert.equal(vm.runInContext("getNumberedPageUrl('https://forum.example/threads/topic.42/page-3',1)",context),"https://forum.example/threads/topic.42/page-4");
  assert.equal(vm.runInContext("getNumberedPageUrl('https://forum.example/threads/topic.42/page-3',-1)",context),"https://forum.example/threads/topic.42/page-2");
  assert.equal(vm.runInContext("getNumberedPageUrl('https://forum.example/threads/topic.42/page-1',-1)",context),null);
  assert.equal(vm.runInContext("getSpecificPageUrl('https://forum.example/threads/topic.42/page-3?x=1',7)",context),"https://forum.example/threads/topic.42/page-7?x=1");
});

test("sextb-style /pg- listing pagination is numbered and control-detectable",()=>{
  const {context}=load();
  const base="https://sextb.net/jav-censored-ljc2ryki";
  assert.equal(vm.runInContext("getPageNumberFromUrl('https://sextb.net/jav-censored-ljc2ryki/pg-2')",context),2);
  assert.equal(vm.runInContext("getNumberedPageUrl('https://sextb.net/jav-censored-ljc2ryki/pg-2',1)",context),base+"/pg-3");
  assert.equal(vm.runInContext("getNumberedPageUrl('https://sextb.net/jav-censored-ljc2ryki/pg-2',-1)",context),base+"/pg-1");
  assert.equal(vm.runInContext("getNumberedPageUrl('https://sextb.net/jav-censored-ljc2ryki/pg-1',-1)",context),null);
  assert.equal(vm.runInContext("getSpecificPageUrl('https://sextb.net/jav-censored-ljc2ryki/pg-2',9)",context),base+"/pg-9");
  assert.equal(vm.runInContext("getNumberedPageUrl('https://sextb.net/jav-censored-ljc2ryki',1)",context),null);

  const numbered=(n)=>el({text:String(n),attrs:{href:`/jav-censored-ljc2ryki/pg-${n}`},pagination:true});
  const desktopNext=el({text:"Next ›",attrs:{href:"/jav-censored-ljc2ryki/pg-2"},pagination:true});
  const mobileNext=el({text:"Next ›",attrs:{href:"/jav-censored-ljc2ryki/pg-2"},pagination:true});
  mobileNext.getClientRects=()=>[];
  const document={querySelector:()=>null,querySelectorAll:()=>[numbered(2),numbered(3),numbered(200),desktopNext,mobileNext]};
  const browser={currentURI:{spec:base},contentDocument:document};
  const rig=load({gBrowser:{selectedTab:{linkedBrowser:browser}}});
  assert.equal(vm.runInContext("findPaginationControl(1)",rig.context),desktopNext);

  const prev=el({text:"‹ Prev",attrs:{href:"/jav-censored-ljc2ryki/pg-1"},pagination:true});
  const prevDoc={querySelector:()=>null,querySelectorAll:()=>[numbered(1),prev,numbered(3)]};
  const prevBrowser={currentURI:{spec:base+"/pg-2"},contentDocument:prevDoc};
  const prevRig=load({gBrowser:{selectedTab:{linkedBrowser:prevBrowser}}});
  assert.equal(vm.runInContext("findPaginationControl(-1)",prevRig.context),prev);
  const validation=vm.runInContext("validateNumberedFallback(current,target,document)",Object.assign(prevRig.context,{
    current:base+"/pg-2",target:base+"/pg-3",document:prevDoc
  }));
  assert.equal(validation.valid,true);
});

test("image-alt-only pagination controls are recognized by their alt text",()=>{
  const control=el({text:"",attrs:{href:"/page/2"},pagination:true});
  control.querySelectorAll=(selector)=>selector==="img[alt]"?[{getAttribute:()=>"Next"}]:[];
  const document={querySelector:()=>null,querySelectorAll:()=>[control]};
  const browser={currentURI:{spec:"https://example.test/page/1"},contentDocument:document};
  const {context}=load({gBrowser:{selectedTab:{linkedBrowser:browser}}});
  assert.equal(vm.runInContext("normalizedText(control)",Object.assign(context,{control})),"next");
  assert.equal(vm.runInContext("findPaginationControl(1)",context),control);
});

test("jump-to-page builds its target from observed numbered links on first pages",()=>{
  const makeRig=(withNumbered)=>{
    let loaded=null;
    const anchors=withNumbered
      ? [2,3,7,200].map((n)=>el({text:String(n),attrs:{href:`/jav-censored-ljc2ryki/pg-${n}`}}))
      : [el({text:"Home",attrs:{href:"/"}})];
    const document={querySelectorAll:()=>[anchors].flat()};
    const browser={currentURI:{spec:"https://sextb.net/jav-censored-ljc2ryki"},contentDocument:document,loadURI:(uri)=>{loaded=uri}};
    const {context}=load({gBrowser:{selectedTab:{linkedBrowser:browser}}});
    context.Services.prefs.getBoolPref=()=>false;
    context.Services.prompt.prompt=(_window,_title,_message,input)=>{input.value="5";return true};
    return {context,loaded:()=>loaded};
  };
  const rig=makeRig(true);
  vm.runInContext("jumpToPage()",rig.context);
  assert.equal(rig.loaded(),"https://sextb.net/jav-censored-ljc2ryki/pg-5");
  const empty=makeRig(false);
  vm.runInContext("jumpToPage()",empty.context);
  assert.equal(empty.loaded(),null);
});

test("a throwing scrollIntoView does not prevent the pagination click",()=>{
  let clicked=0;
  const control=el({text:"Next",attrs:{href:"/chapter/2"},pagination:true});
  control.click=()=>{clicked++};
  control.scrollIntoView=()=>{throw Error("scroll unavailable")};
  const document={querySelector:()=>null,querySelectorAll:()=>[control]};
  const browser={currentURI:{spec:"https://example.test/article"},contentDocument:document};
  const {context}=load({gBrowser:{selectedTab:{linkedBrowser:browser}}});
  context.Services.prefs.getBoolPref=()=>false;
  vm.runInContext("jump(1)",context);
  assert.equal(clicked,1);
});

test("multiple trailing dots are canonicalized away in hosts",()=>{
  const {context}=load();
  assert.equal(vm.runInContext("normalizeNavigationUrl('https://EXAMPLE.test../page/2')",context),"https://example.test/page/2");
  assert.equal(vm.runInContext("canonicalizeHostname('EXAMPLE.test...')",context),"example.test");
  context.Services.prefs.getStringPref=(name,fallback)=>name.endsWith("site-rules")
    ? JSON.stringify({"example.test":{action:"click"}})
    : fallback;
  assert.equal(vm.runInContext("getSiteRule('https://example.test../page/1').action",context),"click");
  assert.equal(vm.runInContext("getMatchedSiteRulePattern('https://example.test../page/1')",context),"example.test");
});
