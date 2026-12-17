const DEFAULTS={mode:"surf",lat:30.346,lon:-86.227,locationName:"Santa Rosa Beach, FL",tideStation:"8729376",notifyScore:72};
// Fallback used only if the NOAA station list can't be fetched (offline, etc.)
const FALLBACK_STATION={id:"8729376",name:"Santa Rosa Hogtown Bayou",state:"FL",lat:30.4,lon:-86.2283};
let tideStations=[FALLBACK_STATION];
let config={...DEFAULTS,...JSON.parse(localStorage.getItem("fishConfig")||"{}")};let lastNotificationKey="",map,forecastMarker,tideMarker;const $=id=>document.getElementById(id);
$("notifyScore").value=config.notifyScore;$("locationName").textContent=config.locationName;
function saveConfig(){config.notifyScore=Number($("notifyScore").value||72);if(!$("tideStation").disabled)config.tideStation=$("tideStation").value.trim();localStorage.setItem("fishConfig",JSON.stringify(config))}
function escapeHtml(v){return String(v).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#039;"})[c])}

// --- Map (v0.3.0 — MapLibre GL rewrite) -----------------------------------
// Switched away from Leaflet's raster <img> tile grid entirely. That grid
// (dozens of small stitched images) is what iOS Safari was occasionally
// mis-compositing — showing tiles from elsewhere, misaligned by a tile or
// two, that a redraw/reload couldn't fix, since the DOM elements themselves
// were the problem, not the data. MapLibre renders the whole map as one
// WebGL canvas, so there's no per-tile DOM compositing for Safari to get
// wrong. Primary source is OpenFreeMap (free vector tiles, no key, no
// limits). If that style ever fails to load, we fall back to a simple
// raster style pointing at CARTO — still rendered through the same single
// canvas, so the fallback doesn't reintroduce the original problem.
const PRIMARY_STYLE="https://tiles.openfreemap.org/styles/liberty";
const FALLBACK_RASTER_STYLE={
  version:8,
  sources:{carto:{type:"raster",tiles:[
    "https://a.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}.png",
    "https://b.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}.png",
    "https://c.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}.png",
    "https://d.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}.png"
  ],tileSize:256,attribution:'&copy; OpenStreetMap contributors &copy; CARTO'}},
  layers:[{id:"carto-layer",type:"raster",source:"carto"}]
};
let mapLoaded=false,usedFallbackStyle=false;
function metersToPixelsAtLat(meters,lat,zoom){
  const metersPerPixel=156543.03392*Math.cos(lat*Math.PI/180)/Math.pow(2,zoom);
  return meters/metersPerPixel;
}
function initMap(){
  if(!window.maplibregl){$("mapStatus").textContent="Map library unavailable";return}
  map=new maplibregl.Map({container:"map",style:PRIMARY_STYLE,center:[config.lon,config.lat],zoom:13,attributionControl:true});
  map.addControl(new maplibregl.NavigationControl({showCompass:false}),"top-right");
  map.on("style.load",()=>{mapLoaded=true;addAccuracyLayer();});
  map.on("error",e=>{
    console.warn("Map error",e&&e.error);
    if(!mapLoaded&&!usedFallbackStyle){
      usedFallbackStyle=true;
      $("mapStatus").textContent="Switching map source…";
      map.setStyle(FALLBACK_RASTER_STYLE);
    }
  });
  updateMapMarkers(false);
  const fixSize=()=>{if(map)map.resize()};
  setTimeout(fixSize,200);
  setTimeout(fixSize,600);
  window.addEventListener("resize",fixSize);
  window.addEventListener("orientationchange",()=>setTimeout(fixSize,300));
}
function addAccuracyLayer(){
  if(!map||!map.isStyleLoaded())return;
  if(!map.getSource("accuracy")){
    map.addSource("accuracy",{type:"geojson",data:{type:"Feature",geometry:{type:"Point",coordinates:[config.lon,config.lat]}}});
    map.addLayer({id:"accuracy-layer",type:"circle",source:"accuracy",paint:{"circle-radius":0,"circle-color":"#176c87","circle-opacity":.1,"circle-stroke-color":"#176c87","circle-stroke-width":1}});
  }
}
function setAccuracyCircle(accuracyMeters){
  if(!map||!map.getSource("accuracy"))return;
  map.getSource("accuracy").setData({type:"Feature",geometry:{type:"Point",coordinates:[config.lon,config.lat]}});
  const px=metersToPixelsAtLat(accuracyMeters,config.lat,map.getZoom());
  map.setPaintProperty("accuracy-layer","circle-radius",px);
}
function updateMapMarkers(recenter=false,accuracy=null){
  if(!map)return;
  if(!forecastMarker){
    const el=document.createElement("div");
    el.style.cssText="width:20px;height:20px;border-radius:50%;background:#176c87;border:3px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.4)";
    forecastMarker=new maplibregl.Marker({element:el}).setLngLat([config.lon,config.lat]).setPopup(new maplibregl.Popup({offset:14}).setHTML(`<strong>${escapeHtml(config.locationName)}</strong><br>Forecast location`)).addTo(map);
  }else{
    forecastMarker.setLngLat([config.lon,config.lat]);
    forecastMarker.getPopup().setHTML(`<strong>${escapeHtml(config.locationName)}</strong><br>Forecast location`);
  }
  if(Number.isFinite(accuracy)&&accuracy>0){
    setAccuracyCircle(accuracy);
  }
  const s=tideStations.find(x=>x.id===config.tideStation);
  if(!s && tideMarker){tideMarker.remove();tideMarker=null}
  if(s){
    if(!tideMarker){
      tideMarker=new maplibregl.Marker({color:"#123047"}).setLngLat([s.lon,s.lat]).setPopup(new maplibregl.Popup({offset:14}).setHTML(`<strong>⚓ ${escapeHtml(s.name)}</strong><br>Used for tide predictions`)).addTo(map);
    }else{
      tideMarker.setLngLat([s.lon,s.lat]);
      tideMarker.getPopup().setHTML(`<strong>⚓ ${escapeHtml(s.name)}</strong><br>Used for tide predictions`);
    }
  }
  $("openMapsLink").href=`https://maps.apple.com/?ll=${config.lat},${config.lon}&q=${encodeURIComponent(config.locationName)}`;
  $("mapStatus").textContent=`${config.lat.toFixed(4)}, ${config.lon.toFixed(4)}`;
  if(recenter){map.stop();map.jumpTo({center:[config.lon,config.lat],zoom:map.getZoom()||14})}
}
// -------------------------------------------------------------------------

// --- Tabs ------------------------------------------------------------------
// Switching tabs shows/hides whole panels (Forecast / Map / Cameras) and
// scrolls back to the top, so the tapped section lands right under the
// sticky tab bar instead of leaving you scrolled mid-page.
function initTabs(){
  const buttons=[...document.querySelectorAll(".tab-button")];
  buttons.forEach(btn=>{
    btn.addEventListener("click",()=>{
      buttons.forEach(b=>{b.classList.toggle("active",b===btn);b.setAttribute("aria-selected",b===btn?"true":"false")});
      document.querySelectorAll(".tab-panel").forEach(p=>p.classList.toggle("active",p.id===`panel-${btn.dataset.tab}`));
      window.scrollTo({top:0,behavior:"smooth"});
      if(btn.dataset.tab==="map"){
        // A map built while its tab is hidden (display:none) measures a
        // 0x0 container. The fix is to not build the map until its panel
        // is actually visible (still true for MapLibre, same as it was for
        // Leaflet).
        if(!map){
          initMap();
        }else{
          setTimeout(()=>map.resize(),50);
          setTimeout(()=>map.resize(),300);
        }
      }
      if(btn.dataset.tab==="cameras"){renderCameras()}
    });
  });
}

const spots = {
  walton: {lat:30.346, lon:-86.227, mode:"surf", name:"Santa Rosa Beach, FL",
    guide:"Florida surf example: for pompano, try a sand flea on a circle hook and a bottom rig. Local presence varies.",
    source:"https://myfwc.com/fishing/basics/"},
  ocean: {lat:33.888, lon:-78.436, mode:"surf", name:"Ocean Isle Beach Pier, NC",
    camera:"https://oibpier.com/webcam", cameraName:"Ocean Isle Beach Pier webcam"},
  louisville: {lat:38.28, lon:-85.793, mode:"river", name:"Ohio River, Louisville",
    guide:"Summer example: white bass may use current breaks. A shallow-running baitfish imitation is a starting lure when fish are feeding at the surface.",
    source:"https://fw.ky.gov/Fish/Pages/Summer-Fishing-Tips.aspx"},
  marina: {lat:44.099, lon:-87.651, mode:"lake", name:"Manitowoc Marina, Lake Michigan",
    guide:"Lake Michigan species example: yellow perch. In open water, try light spinning tackle and a small jig. Check seasonal access and current local rules.",
    source:"https://dnr.wisconsin.gov/topic/Fishing/species/yperch.html",
    camera:"https://www.manitowoc-marina.com/harbor-cam/", cameraName:"Manitowoc Marina harbor camera"}
};
function selectedSpot(){
  return Object.values(spots).find(s => s.lat === config.lat && s.lon === config.lon && s.mode === config.mode);
}
function milesBetween(lat1,lon1,lat2,lon2){
  const R=3958.8,toRad=d=>d*Math.PI/180,dLat=toRad(lat2-lat1),dLon=toRad(lon2-lon1);
  const a=Math.sin(dLat/2)**2+Math.cos(toRad(lat1))*Math.cos(toRad(lat2))*Math.sin(dLon/2)**2;
  return R*2*Math.atan2(Math.sqrt(a),Math.sqrt(1-a));
}
function renderCameras(){
  $("cameraStatus").textContent="No verified camera listed for this location.";
  $("cameraGrid").replaceChildren();
  const spot = selectedSpot();
  if (spot?.camera) {
    $("cameraStatus").textContent = "Publisher camera page • stream availability varies";
    $("cameraGrid").innerHTML = '<a class="button-link" target="_blank" rel="noopener" href="' + spot.camera + '">' + spot.cameraName + '</a>';
  }
}

// --- Tide stations -------------------------------------------------------
// NOAA's own public station directory (no key needed) — fetched once,
// then filtered/sorted by distance from the current forecast location,
// same pattern as the live cams list.
const NOAA_STATIONS_URL="https://api.tidesandcurrents.noaa.gov/mdapi/prod/webapi/stations.json?type=tidepredictions";
let tideStationsLoaded=false;
async function loadTideStations(){
  if(tideStationsLoaded)return tideStations;
  try{
    const r=await fetch(NOAA_STATIONS_URL,{cache:"no-store"});
    if(!r.ok)throw new Error(`${r.status} from NOAA station list`);
    const data=await r.json();
    const list=(data.stationList||data.stations||[]).filter(s=>Number.isFinite(s.lat)&&Number.isFinite(s.lng)).map(s=>({id:String(s.id),name:s.name,state:s.state||"",lat:s.lat,lon:s.lng}));
    if(list.length)tideStations=list;
    tideStationsLoaded=true;
  }catch(err){
    console.warn("NOAA station list unavailable, using fallback station",err);
    tideStations=[FALLBACK_STATION];
  }
  return tideStations;
}
function renderTideStationOptions(){
  const coastal = config.mode === "surf";
  $("stationLabel").hidden = !coastal;
  const nearby = coastal ? tideStations.map(s => ({...s, miles:milesBetween(config.lat, config.lon, s.lat, s.lon)}))
    .filter(s => s.miles <= 25).sort((a,b) => a.miles-b.miles) : [];
  const select = $("tideStation");
  const pending = coastal && config.tideStation && !tideStationsLoaded && !tideStations.some(s => s.id === config.tideStation);
  select.disabled = Boolean(pending);
  if (pending) { select.innerHTML = '<option value="">Station awaiting NOAA verification</option>'; return; }
  select.innerHTML = '<option value="">No tide station selected</option>' +
    nearby.map(s => '<option value="' + escapeHtml(s.id) + '">' + escapeHtml(s.name) + ' (' + s.miles.toFixed(1) + ' mi)</option>').join("");
  select.value = nearby.some(s => s.id === config.tideStation) ? config.tideStation : "";
}
function renderNwsFlagStatus(){
  const messages = {
    surf:"Check posted beach flags, waves and local lifeguard instructions.",
    lake:"Check waves, observed lake levels and shoreline advisories locally.",
    river:"Check river stage, flow and dam releases with the local gauge operator."
  };
  $("nwsFlagContent").textContent = messages[config.mode];
  $("shoreScope").hidden = selectedSpot() !== spots.marina;
  if (selectedSpot() === spots.marina) $("nwsFlagContent").innerHTML += ' Nearshore marine hazards and wave conditions are unchecked. <a href="https://marine.weather.gov/MapClick.php?zoneid=LMZ543" target="_blank" rel="noopener">NWS nearshore forecast for Two Rivers to Sheboygan</a>.';
  if (selectedSpot() === spots.walton) $("nwsFlagContent").innerHTML += ' <a href="https://www.visitsouthwalton.com/beach-safety/">South Walton beach safety</a>';
}
function renderFishActivity(){
  const spot = selectedSpot();
  const tips = {
    surf:"Surf starter: try a single-hook bottom rig with enough weight to hold in the wash. Choose bait for a species documented locally.",
    lake:"Lake starter: try a light spinning rod, small jig or float rig. Match lure size to the local target species.",
    river:"River starter: try a jig along a current break. Adjust weight to maintain contact and check local bait restrictions."
  };
  $("speciesStatus").textContent = spot?.guide ? "Regional example" : "Water-type guide";
  $("speciesList").textContent = spot?.guide || tips[config.mode] + " Local species and season are unverified here.";
  if (spot === spots.marina) $("speciesList").textContent += " This guidance is for shore fishing. Nearshore hazards and waves are unchecked.";
  if (spot?.source) $("speciesList").innerHTML += ' <a href="' + spot.source + '" target="_blank" rel="noopener">Fisheries reference</a>';
}
function windMph(value){
  const match = /^(\d+(?:\.\d+)?)(?:\s*(?:to|-)\s*(\d+(?:\.\d+)?))?\s+mph$/i.exec(String(value).trim());
  if (!match) return NaN;
  const low = Number(match[1]), high = Number(match[2] ?? match[1]);
  return high >= low && Number.isFinite(high) ? high : NaN;
}
function validPeriod(p){
  const rain = p?.probabilityOfPrecipitation?.value;
  return Number.isFinite(Date.parse(p?.startTime)) && Date.parse(p.endTime) > Date.parse(p.startTime) &&
    Number.isFinite(windMph(p.windSpeed)) && Number.isFinite(rain) && rain >= 0 && rain <= 100 &&
    Number.isFinite(p.temperature) && typeof p.shortForecast === "string" && p.shortForecast.trim().length > 0;
}
function dateYmd(d){return `${d.getFullYear()}${String(d.getMonth()+1).padStart(2,"0")}${String(d.getDate()).padStart(2,"0")}`}function fmtTime(d){return new Intl.DateTimeFormat("en-US",{weekday:"short",month:"short",day:"numeric",hour:"numeric",minute:"2-digit"}).format(d)}
function fmtHour(d){return new Intl.DateTimeFormat("en-US",{hour:"numeric",minute:"2-digit"}).format(d)}
function dayLabel(d){const today=new Date(),tom=new Date(Date.now()+86400000);if(d.toDateString()===today.toDateString())return"Today";if(d.toDateString()===tom.toDateString())return"Tomorrow";return new Intl.DateTimeFormat("en-US",{weekday:"long",month:"short",day:"numeric"}).format(d)}
function fmtHourShort(d){const h=d.getHours(),suffix=h<12?"a":"p";let hh=h%12;if(hh===0)hh=12;return `${hh}${suffix}`}
// Horizontally scrollable bar chart: one bar per hour, height/color show
// the score, day boundaries get a short weekday label instead of a
// separate divider row. Tap a bar to see that hour's full detail below.
let lastWindows=[];
function renderWindowsChart(windows){
  lastWindows=windows;
  let lastDay=null;
  return windows.map((w,i)=>{
    const dayKey=w.start.toDateString();
    const isNewDay=dayKey!==lastDay;
    lastDay=dayKey;
    const label=(isNewDay?new Intl.DateTimeFormat("en-US",{weekday:"short"}).format(w.start)+" ":"")+fmtHourShort(w.start);
    if (w.thunder) return `<button type="button" class="chart-bar-wrap" data-idx="${i}" aria-label="${escapeHtml(fmtTime(w.start))}, excluded for lightning risk"><strong>Lightning</strong><span>Excluded</span><span class="chart-time">${escapeHtml(label)}</span></button>`;
    const heightPct=Math.max(4,w.score);
    return `<button type="button" class="chart-bar-wrap${isNewDay?" chart-new-day":""}" data-idx="${i}" aria-label="${escapeHtml(fmtTime(w.start))}, score ${w.score}"><span class="chart-score">${w.score}</span><span class="chart-bar-track"><span class="chart-bar ${w.verdict.toLowerCase()}" style="height:${heightPct}%"></span></span><span class="chart-time">${escapeHtml(label)}</span></button>`;
  }).join("");
}
function showWindowDetail(idx){
  const w=lastWindows[idx];
  const el=$("windowDetail");
  if(!w||!el)return;
  if(w.thunder){
    el.textContent = fmtTime(w.start) + " — Excluded for lightning risk. Thunderstorms or lightning appear in the forecast for this hour.";
    return;
  }
  el.innerHTML=`<strong>${escapeHtml(fmtTime(w.start))}</strong> — <span class="badge ${w.verdict.toLowerCase()}">${w.score}</span> ${escapeHtml(w.verdict)}<br>${w.temp??"—"}°F • Wind ${w.wind} mph • Rain ${w.rain}%<br>${escapeHtml(w.tide)}<br>${escapeHtml(w.reasons.slice(0,3).join(" • "))}`;
}
async function getJson(url){const r=await fetch(url,{cache:"no-store",headers:{Accept:"application/geo+json, application/json"}});if(!r.ok)throw new Error(`${r.status} from ${new URL(url).hostname}`);const date = r.headers?.get("Date"), age = r.headers?.get("Age");
  if (date != null && (!Number.isFinite(Date.parse(date)) || Date.now()-Date.parse(date)>3600000) ||
      age != null && (!/^\d+$/.test(age) || Number(age)>3600)) throw new Error("Provider response is stale");
  return r.json()}
async function fetchWeather(){
  const point = [config.lat, config.lon].map(n => n.toFixed(4)).join(",");
  const info = await getJson("https://api.weather.gov/points/" + point);
  const [hourly, alerts] = await Promise.all([
    getJson(info.properties.forecastHourly),
    getJson("https://api.weather.gov/alerts/active?point=" + point)
  ]);
  const periods = hourly.properties?.periods;
  const now = Date.now();
  for (const stamp of [hourly.properties?.updateTime,hourly.properties?.updated,hourly.properties?.generatedAt]) {
    if (stamp === undefined) continue;
    const age = now - Date.parse(stamp);
    if (!Number.isFinite(age) || age < -300000 || age > 86400000) throw new Error("Hourly forecast issuance is stale");
  }
  if (!Array.isArray(periods) || !periods.every(validPeriod) || !periods.some(p => Date.parse(p.startTime) <= now && Date.parse(p.endTime) > now) ||
      alerts.type !== "FeatureCollection" || !Array.isArray(alerts.features) || alerts.features.some(f => !f?.properties?.event)) {
    throw new Error("Current hourly forecast or alert data unavailable");
  }
  // A freshly fetched empty FeatureCollection may omit "updated". If present,
  // require a collection update within one hour; CAP rows carry their own validity interval.
  if (alerts.updated !== undefined) {
    const age = now - Date.parse(alerts.updated);
    if (!Number.isFinite(age) || age < 0 || age > 3600000) throw new Error("Alert feed timestamp unavailable or stale");
  }
  for (const {properties:p} of alerts.features) {
    const sent = Date.parse(p.sent), expires = Date.parse(p.expires);
    if (!Number.isFinite(sent) || sent > now || !Number.isFinite(expires) || expires <= now ||
        (p.ends != null && !(Date.parse(p.ends) > now))) throw new Error("Alert validity could not be verified");
  }
  return {periods, alerts: alerts.features};
}
async function fetchTides(){const b=new Date(),e=new Date(Date.now()+3*86400000),p=new URLSearchParams({product:"predictions",application:"SurfFishingPhone",begin_date:b.toISOString().slice(0,10).replaceAll("-",""),end_date:e.toISOString().slice(0,10).replaceAll("-",""),datum:"MLLW",station:config.tideStation,time_zone:"gmt",units:"english",interval:"hilo",format:"json"});try{const d=await getJson(`https://api.tidesandcurrents.noaa.gov/api/prod/datagetter?${p}`);return (Array.isArray(d.predictions) ? d.predictions : []).flatMap(row => {
  if (!row || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(row.t) ||
      !["H","L"].includes(row.type) || !/^-?\d+(?:\.\d+)?$/.test(String(row.v))) return [];
  const iso = row.t.replace(" ","T") + ":00.000Z";
  const time = new Date(iso), feet = Number(row.v);
  if (!Number.isFinite(time.getTime()) || time.toISOString() !== iso || !Number.isFinite(feet)) return [];
  return [{time, feet, type:row.type === "H" ? "High" : "Low"}];
})}catch(err){console.warn("Tide data unavailable",err);return[]}}
function dangerAlerts(f){const terms=["hurricane","tropical storm","storm surge","tornado","high surf","rip current","flash flood","severe thunderstorm","special marine warning"];return[...new Set(f.map(x=>x.properties?.event||"").filter(e=>terms.some(t=>e.toLowerCase().includes(t))))]}
function nearestTide(start,tides){if(!tides.length)return{note:"Tide unavailable",bonus:0};const n=tides.reduce((a,b)=>Math.abs(b.time-start)<Math.abs(a.time-start)?b:a),hours=Math.abs(n.time-start)/3600000;if(hours>12)return{note:"Tide unavailable",bonus:0};return{note:`${n.type} ${n.time.toLocaleTimeString("en-US",{hour:"numeric",minute:"2-digit",timeZone:"UTC",timeZoneName:"short"})} (${n.feet.toFixed(1)} ft)`,bonus:Math.max(0,10-hours*4)}}
function scorePeriod(p,tides,dangers){const start=new Date(p.startTime),wind=windMph(p.windSpeed),rain=Number(p.probabilityOfPrecipitation?.value||0),thunder=/thunder|lightning/i.test(p.shortForecast) || (typeof p.detailedForecast === "string" && /thunder|lightning/i.test(p.detailedForecast)),reasons=[];let score=100;if(dangers.length){score-=65;reasons.push(`Active hazard: ${dangers.slice(0,2).join(", ")}`)}if(thunder){score-=45;reasons.push("Thunderstorms possible")}else if(rain>=70){score-=28;reasons.push(`Heavy rain risk ${rain}%`)}else if(rain>=40){score-=15;reasons.push(`Rain risk ${rain}%`)}else if(rain<=20){score+=4;reasons.push("Low rain chance")}if(wind>=25){score-=35;reasons.push(`Very strong wind ${wind} mph`)}else if(wind>=18){score-=22;reasons.push(`Strong wind ${wind} mph`)}else if(wind>=13){score-=10;reasons.push(`Breezy ${wind} mph`)}else if(wind>=3){score+=8;reasons.push(`Manageable wind ${wind} mph`)}const tide=config.mode === 'surf' ? nearestTide(start,tides) : {note:'Inland water',bonus:0};score+=tide.bonus;if(tide.bonus>=5)reasons.push("Good moving-water timing");score=Math.max(0,Math.min(100,Math.round(score)));const verdict=score>=80?"Excellent":score>=68?"Good":score>=50?"Marginal":"Avoid";return{start,thunder,temp:p.temperature,wind,rain,tide:tide.note,score,verdict,reasons}}
let forecastRequest = 0;
function forecastKey(){
  return JSON.stringify(["forecast-v2", config.lat, config.lon, config.tideStation, config.mode]);
}
function clearForecast(){
  lastWindows = [];
  $("bestTime").textContent = "—";
  $("bestScore").textContent = "—";
  $("bestSummary").textContent = "No current recommendation.";
  $("windowDetail").replaceChildren();
  $("windowsChart").replaceChildren();
  $("updatedAt").textContent = "—";
  $("safetyCard").className = "card safety warning";
  $("safetyText").textContent = "";
}
async function refresh(){
  const request = ++forecastRequest;
  clearForecast();
  $("refreshBtn").disabled = true;
  $("safetyTitle").textContent = "Checking forecast and alerts…";
  let key;
  try {
    saveConfig();
    key = forecastKey();
    updateMapMarkers(false);
    const [{periods, alerts}, tides] = await Promise.all([fetchWeather(), config.mode === 'surf' && config.tideStation && !$("tideStation").disabled ? fetchTides() : []]);
    if (request !== forecastRequest || key !== forecastKey()) return;
    const dangers = [...new Set(alerts.map(f => f.properties.event))];
    const windows = periods.slice(0,48).filter(p => Date.parse(p.endTime) > Date.now()).map(p => scorePeriod(p,tides,dangers));
    if (!windows.length) throw new Error("Hourly forecast incomplete");
    const savedAt = new Date().toISOString();
    $("updatedAt").textContent = "Checked " + fmtTime(new Date(savedAt));
    $("safetyCard").className = dangers.length ? "card safety danger" : "card safety";
    $("safetyTitle").textContent = dangers.length ? "Active weather alerts" : "No active NWS alerts reported";
    $("safetyText").textContent = dangers.length ? dangers.join(", ") : "Check conditions at the water and follow local instructions.";
    if (!dangers.length) {
      const eligible = windows.filter(w => w.wind < 25 && (!(config.mode === "surf") || w.tide !== "Tide unavailable"));
      $("windowsChart").innerHTML = renderWindowsChart(eligible);
      if (!eligible.length) $("bestSummary").textContent = "No recommendation: strong wind or missing tide evidence.";
      const best = eligible.filter(w => !w.thunder && Number.isFinite(w.score) && w.start > new Date()).sort((a,b) => b.score-a.score)[0];
      if (!best && windows.some(w => w.thunder && w.start > new Date())) $("bestSummary").textContent = "No eligible upcoming window. Thunderstorms are in the forecast.";
      if (best) {
        $("bestTime").textContent = fmtTime(best.start);
        $("bestScore").textContent = best.score;
        $("bestSummary").textContent = best.verdict + " • " + best.tide;
        showWindowDetail(eligible.indexOf(best));
        maybeNotify(best,dangers);
      }
    }
    try { localStorage.setItem(key, JSON.stringify({savedAt})); } catch {}
  } catch (error) {
    if (request !== forecastRequest || (key && key !== forecastKey())) return;
    clearForecast();
    $("safetyTitle").textContent = "Live update unavailable";
    $("safetyText").textContent = "Current NWS forecast and alerts could not be verified for this spot. Coverage varies by location. Consult your local weather service.";
    try {
      const saved = JSON.parse(localStorage.getItem(key));
      if (saved && Number.isFinite(Date.parse(saved.savedAt))) {
        $("updatedAt").textContent = "Last successful check " + fmtTime(new Date(saved.savedAt));
      }
    } catch {}
  } finally {
    if (request === forecastRequest) $("refreshBtn").disabled = false;
  }
}
async function maybeNotify(best,dangers){if(!best||best.thunder||!Number.isFinite(best.wind)||best.wind>=25||(config.mode === "surf" && best.tide==="Tide unavailable")||!Number.isFinite(best.score)||dangers.length||!("Notification"in window)||Notification.permission!=="granted"||best.score<config.notifyScore)return;const key=`${best.start.toISOString()}-${best.score}`;if(key===lastNotificationKey)return;lastNotificationKey=key;new Notification("Fishing forecast window",{body:`${fmtTime(best.start)}: ${best.score}/100 (${best.verdict}). ${best.tide}`,icon:"icons/icon-192.png"})}
$("refreshBtn").addEventListener("click",refresh);$("notifyScore").addEventListener("change",saveConfig);$("tideStation").addEventListener("change",refresh);$("centerMapBtn").addEventListener("click",()=>updateMapMarkers(true));$("locationBtn").addEventListener("click",()=>{if(!navigator.geolocation){alert("Location is not supported on this device.");return}$("mapStatus").textContent="Finding your location…";const ticket=++locationTicket;navigator.geolocation.getCurrentPosition(pos=>{if(ticket!==locationTicket)return; applySpot(pos.coords.latitude,pos.coords.longitude,$("mode").value,"Current location")},err=>{$("mapStatus").textContent="Location not changed";alert(`Location permission was not granted: ${err.message}`)},{enableHighAccuracy:true,timeout:15000,maximumAge:60000})});$("notifyBtn").addEventListener("click",async()=>{if(!("Notification"in window)){alert("Notifications are not supported here.");return}const result=await Notification.requestPermission();alert(result==="granted"?"Notifications enabled while the app is open.":"Notification permission was not granted.")});$("dismissInstall").addEventListener("click",()=>$("installCard").classList.add("hidden"));if(navigator.standalone!==true)$("installCard").classList.remove("hidden");if("serviceWorker"in navigator)navigator.serviceWorker.register("service-worker.js");$("windowsChart").addEventListener("click",e=>{const btn=e.target.closest(".chart-bar-wrap");if(!btn)return;showWindowDetail(Number(btn.dataset.idx))});let locationTicket=0;
function applySpot(lat,lon,mode,name){
  if(!Number.isFinite(lat)||Math.abs(lat)>90||!Number.isFinite(lon)||Math.abs(lon)>180||!["surf","lake","river"].includes(mode)) return;
  locationTicket++;
  if(lat!==config.lat || lon!==config.lon || mode!==config.mode) config.tideStation="";
  Object.assign(config,{lat,lon,mode,locationName:name});
  $("locationName").textContent=name;
  $("lat").value=lat;
  $("lon").value=lon;
  $("mode").value=mode;
  $("spotPreset").value=Object.keys(spots).find(k=>spots[k]===selectedSpot()) || "";
  renderTideStationOptions();
  saveConfig();
  updateMapMarkers(true);
  renderCameras();
  renderNwsFlagStatus();
  renderFishActivity();
  if(mode==="surf") {
    const pending = $("tideStation").disabled;
    loadTideStations().then(()=>{
      renderTideStationOptions();
      if(pending && !$("tideStation").disabled && config.lat===lat && config.lon===lon && config.mode===mode) refresh();
    });
  }
  return refresh();
}
$("spotPreset").addEventListener("change",()=>{
  const spot=spots[$("spotPreset").value];
  if(spot){$("lat").value=spot.lat;$("lon").value=spot.lon;$("mode").value=spot.mode;}
});
$("spotForm").addEventListener("submit",event=>{
  event.preventDefault();
  const lat=$("lat").valueAsNumber, lon=$("lon").valueAsNumber, mode=$("mode").value;
  const spot=Object.values(spots).find(s=>s.lat===lat&&s.lon===lon&&s.mode===mode);
  return applySpot(lat,lon,mode,spot?.name || lat+", "+lon);
});
initTabs();
applySpot(config.lat,config.lon,config.mode,config.locationName);

// Mobile browsers can freeze timers in the background; a history-restored page
// can likewise still have old advice in its DOM. Revalidate when it reappears.
let resumeRefresh;
function recheckOnReturn(){
  if(!resumeRefresh) resumeRefresh=refresh().finally(()=>{resumeRefresh=undefined;});
  return resumeRefresh;
}
document.addEventListener("visibilitychange",()=>{
  if(document.visibilityState==="visible") return recheckOnReturn();
});
window.addEventListener("pageshow",event=>{
  if(event.persisted) return recheckOnReturn();
});
setInterval(()=>{if(document.visibilityState!=="hidden") refresh();},15*60*1000);
