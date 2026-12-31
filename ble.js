/* Bluetooth attendance: the lecturer's phone broadcasts a code that changes every 30 seconds */
import {supabase} from './common.js';
import {codeFor} from './offline.js';

const UUID='7a1e0000-52a7-4d9b-9c11-72756e617474';
const plugins=()=>window.Capacitor?.isNativePlatform?.()?window.Capacitor.Plugins:null;
let timer=null,sent='';

export async function stopBroadcast(){
  clearInterval(timer);timer=null;sent='';
  const P=plugins();if(!P?.BleAdvertiser)return;
  await P.BleAdvertiser.stop().catch(()=>{});
  await P.BleAdvertiser.secure({on:false}).catch(()=>{});
  await P.KeepAwake?.allowSleep().catch(()=>{});
}

export async function broadcast(secret,expiresAt,status){
  const P=plugins();
  if(!P)return void(status.textContent='Bluetooth attendance works only in the Android app.');
  if(!P.BleAdvertiser)return void(status.textContent='This app version has no Bluetooth. Install the newest APK.');
  await stopBroadcast();
  const tick=async()=>{
    if(new Date(expiresAt)<=new Date())return stopBroadcast();
    const code=await codeFor(secret+':ble',Date.now());
    if(code===sent)return;
    try{await P.BleAdvertiser.start({uuid:UUID,data:code});sent=code;status.textContent='🔵 Bluetooth is ON. Students can now mark with Bluetooth. Keep this screen open.'}
    catch(e){status.textContent='[BLE-02] Bluetooth is not broadcasting: '+e.message+'. Students can still use location.'}
  };
  await P.KeepAwake?.keepAwake().catch(()=>{});
  await P.BleAdvertiser.secure({on:true}).catch(()=>{});
  timer=setInterval(tick,3000);await tick();
}

async function findSignal(){
  const B=plugins().BluetoothLe;
  await B.initialize();
  if(!(await B.isEnabled()).value)await B.requestEnable();
  let done,listener;
  const found=new Promise(ok=>{done=ok});
  listener=await B.addListener('onScanResult',r=>{
    const hex=r.serviceData?.[UUID];if(!hex)return;
    const text=hex.replace(/\s/g,'').match(/../g).map(x=>String.fromCharCode(parseInt(x,16))).join('');
    if(/^\d{6}$/.test(text))done(text);
  });
  const limit=setTimeout(()=>done(null),8000);
  try{await B.requestLEScan({allowDuplicates:true});return await found}
  finally{clearTimeout(limit);await B.stopLEScan().catch(()=>{});await listener.remove()}
}

/* true = marked. false = fall back to location */
export async function markByBluetooth(pin,device,status){
  if(!plugins()?.BluetoothLe)return false;
  status.textContent='Searching for the class by Bluetooth…';
  let code;
  try{code=await findSignal()}catch(e){console.warn(e);status.textContent='[BLE-03] Bluetooth could not be used. Turn it on and allow Nearby devices. Tap Use location instead.';return false}
  if(!code){status.textContent='Class signal not found. Move closer to the lecturer and try again, or tap Use location instead.';return false}
  const {data,error}=await supabase.rpc('mark_attendance_ble',{p_pin:pin,p_code:code,p_device:device});
  if(error)throw error;
  if(data.ok)return true;
  if(data.message.startsWith('[BLE-01]')){status.textContent=data.message+' Try again, or tap Use location instead.';return false}
  throw new Error(data.message);
}
supabase.auth.onAuthStateChange(event=>{if(event==='SIGNED_OUT')stopBroadcast()});
