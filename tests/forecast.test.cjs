const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

function openApp(options={}) {
  const elements = new Map(), storage = new Map(), notifications = [], requests = [];
  if(options.config) storage.set("fishConfig",JSON.stringify(options.config));
  function element(id) {
    if (!elements.has(id)) elements.set(id, {
      value: "", textContent: "", innerHTML: "", classList: {add(){}, remove(){}, toggle(){}},
      get valueAsNumber(){ return this.value === "" ? NaN : Number(this.value); },
      addEventListener(event, listener){ this[event] = listener; },
      replaceChildren(){ this.innerHTML = ""; }
    });
    return elements.get(id);
  }
  let offline = false;
  const now = Date.now();
  const periods = [-1,1].map(offset => ({
    startTime: new Date(now + offset*3600000).toISOString(),
    endTime: new Date(now + (offset+2)*3600000).toISOString(),
    windSpeed:"5 mph", shortForecast:"Clear", probabilityOfPrecipitation:{value:10}, temperature:70
  }));
  const context = vm.createContext({
    document:{getElementById:element, querySelectorAll:()=>[]},
    navigator:{}, window:{Notification:true}, URL, URLSearchParams, console, setInterval(){},
    Notification:class {static permission="granted"; constructor(title,options){ notifications.push(options.body); }},
    localStorage:{getItem:key=>storage.get(key) ?? null, setItem:(key,value)=>storage.set(key,value)},
    fetch:async (url,init) => {
      if (!url.includes("stations.json") && !url.includes("stations?")) assert.equal(init?.cache,"no-store");
      requests.push(url);
      if (offline && url.includes("/points/")) throw Error("offline fixture");
      let data = {};
      if (url.includes("/points/")) data = {properties:{forecastHourly:"https://fixture.test/hourly"}};
      if (url.endsWith("/hourly")) data = {properties:{periods}};
      if (url.includes("/alerts/")) data = {type:"FeatureCollection",features:[]};
      if (url.includes("datagetter")) data = {predictions:[{t:"not-a-time",v:"x",type:"H"}]};
      if (options.reply) data=await options.reply(url,data);
      const headers={get:key=>url.includes("/alerts/") ? options.headers?.[key] ?? null : null};
      return {ok:true, headers,json:async()=>data};
    }
  });
  vm.runInContext(fs.readFileSync(require.resolve("../app.js"),"utf8"), context);
  return {element,storage,notifications,requests,setOffline(value){offline=value;}};
}

test("malformed tide at startup and failed refresh", async () => {
  const app = openApp();
  await new Promise(setImmediate);
  assert.ok(app.requests.some(url => url.includes("datagetter")));
  assert.equal(app.element("bestScore").textContent,"—");
  assert.match(app.element("bestSummary").textContent,/missing tide/);
  assert.equal(app.notifications.length,0);
  const saved = [...app.storage].filter(([key]) => key.includes("forecast-v2"));
  const count = app.notifications.length;
  app.setOffline(true);
  await app.element("refreshBtn").click();
  assert.deepEqual([...app.storage].filter(([key]) => key.includes("forecast-v2")),saved);
  assert.equal(app.notifications.length,count);
  assert.equal(app.element("bestScore").textContent,"—");
  assert.match(app.element("updatedAt").textContent,/Last successful/);
});

test("spot form selects lake, river, coastal and unsupported locations", async () => {
  const app=openApp(), el=app.element;
  await new Promise(setImmediate);
  async function select(id) {
    el("spotPreset").value=id;
    el("spotPreset").change();
    app.requests.length=0;
    await el("spotForm").submit({preventDefault(){}});
  }
  await select("marina");
  assert.ok(!app.requests.some(url=>url.includes("noaa.gov")));
  assert.match(el("cameraGrid").innerHTML,/manitowoc-marina/);
  assert.match(el("speciesList").textContent,/perch/);
  await select("louisville");
  assert.ok(!app.requests.some(url=>url.includes("noaa.gov")));
  assert.match(el("speciesList").textContent,/white bass/);
  assert.equal(el("cameraGrid").innerHTML,"");
  await select("ocean");
  assert.match(el("cameraGrid").innerHTML,/oibpier/);
  el("lat").value=25.04; el("lon").value=-77.35; el("mode").value="surf";
  app.setOffline(true);
  await el("spotForm").submit({preventDefault(){}});
  assert.match(el("safetyText").textContent,/could not be verified/);
  assert.equal(el("cameraGrid").innerHTML,"");
  assert.equal(el("bestScore").textContent,"—");
});

const stale = new Date(Date.now()-48*3600000).toISOString();
const future = new Date(Date.now()+3600000).toISOString();
function validTides(){return {predictions:[{t:future.slice(0,16).replace("T"," "),v:"2.1",type:"H"}]};}
for(const [scenario,change,headers] of [
  ["current empty alerts",()=>{},{}],
  ["stale hourly issuance",(url,d)=>{if(url.endsWith("/hourly"))d.properties.updated=stale;},{}],
  ["stale HTTP date",()=>{},{Date:new Date(stale).toUTCString()}],
  ["stale HTTP age",()=>{},{Age:"172800"}],
  ["stale alert update",(url,d)=>{if(url.includes("/alerts/"))d.updated=stale;},{}],
  ["expired alert",(url,d)=>{if(url.includes("/alerts/"))d.features=[{properties:{event:"Flood",sent:stale,expires:stale}}];},{}],
  ["strong wind range",(url,d)=>{if(url.endsWith("/hourly"))d.properties.periods.forEach(p=>p.windSpeed="5 to 25 mph");},{}],
  ["unsupported wind units",(url,d)=>{if(url.endsWith("/hourly"))d.properties.periods[1].windSpeed="5 knots";},{}],
  ["missing precipitation",(url,d)=>{if(url.endsWith("/hourly"))d.properties.periods[1].probabilityOfPrecipitation.value=null;},{}]
]){
  test(scenario,async()=>{
    const app=openApp({headers,reply:(url,data)=>{
      change(url,data);
      return url.includes("datagetter") ? validTides() : data;
    }});
    await new Promise(setImmediate);
    const eligible=scenario==="current empty alerts";
    assert.equal(app.notifications.length,eligible ? 1 : 0);
    assert.equal(app.element("bestScore").textContent==="—",!eligible);
  });
}

for(const near of [true,false]){
  test("pending saved station, nearby="+near,async()=>{
    let release;
    const waiting=new Promise(resolve=>release=resolve);
    const config={lat:33.888,lon:-78.436,mode:"surf",tideStation:"1234567"};
    const app=openApp({config,reply:async(url,data)=>{
      if(url.includes("/mdapi/")){
        await waiting;
        return {stations:[{id:"1234567",name:"Fixture",lat:near?33.89:30,lng:-78.44}]};
      }
      return data;
    }});
    await new Promise(setImmediate);
    assert.equal(JSON.parse(app.storage.get("fishConfig")).tideStation,"1234567");
    assert.ok(!app.requests.some(url=>url.includes("datagetter")));
    release();await new Promise(setImmediate);
    assert.equal(app.element("tideStation").value,near?"1234567":"");
    assert.equal(app.requests.some(url=>url.includes("station=1234567")),near);
  });
}

for (const mode of ["surf","lake","river"]) {
  test(mode + ": thunder stays visible but cannot trigger Best or notification", async () => {
    const app = openApp({config:{mode,notifyScore:1},reply:(url,data)=>{
      if(url.endsWith("/hourly")) data.properties.periods[1].shortForecast="Chance Thunderstorms";
      return url.includes("datagetter") ? validTides() : data;
    }});
    await new Promise(setImmediate);
    assert.equal(app.element("bestScore").textContent,"—");
    assert.match(app.element("bestSummary").textContent,/Thunderstorms/);
    assert.match(app.element("windowsChart").innerHTML,/excluded for lightning risk/);
    assert.equal(app.notifications.length,0);
  });
}

test("mixed future hours select clear weather and explain a detailed-forecast lightning exclusion",async()=>{
  const app=openApp({config:{mode:"lake",notifyScore:1},reply:(url,data)=>{
    if (url.endsWith("/hourly")) {
      const storm=data.properties.periods[1];
      data.properties.periods.push({...storm,startTime:new Date(Date.now()+7200000).toISOString(),endTime:new Date(Date.now()+10800000).toISOString()});
      storm.detailedForecast="Chance of lightning";
    }
    return data;
  }});
  await new Promise(setImmediate);
  assert.match(String(app.element("bestScore").textContent),/^\d+$/);
  assert.equal(app.notifications.length,1);
  const button=app.element("windowsChart").innerHTML.match(/<button[^>]*excluded for lightning risk[^>]*>[\s\S]*?<\/button>/)[0];
  assert.doesNotMatch(button,/score|chart-bar-track|good|excellent/i);
  app.element("windowsChart").click({target:{closest:()=>({dataset:{idx:"1"}})}});
  assert.match(app.element("windowDetail").textContent,/Excluded for lightning risk/);
  assert.doesNotMatch(app.element("windowDetail").textContent,/score|good|excellent/i);
});
