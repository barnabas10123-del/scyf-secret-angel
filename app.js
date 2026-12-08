import {initializeApp} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js';
import {getAuth,signInWithEmailAndPassword,signInWithPopup,GoogleAuthProvider,signOut,onAuthStateChanged,createUserWithEmailAndPassword,deleteUser,inMemoryPersistence,setPersistence} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js';
import {getFirestore,doc,collection,getDoc,getDocs,setDoc,deleteDoc,writeBatch,runTransaction,onSnapshot} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js';
import {config} from './config.js';
const app=initializeApp(config),auth=getAuth(app),db=getFirestore(app), provision=getAuth(initializeApp(config,'provision')); await setPersistence(provision,inMemoryPersistence);
const $=id=>document.getElementById(id), owner='barnabas10123@gmail.com', ref=(c,id)=>doc(db,c,id), event=ref('event','main');
const hex=n=>Array.from(crypto.getRandomValues(new Uint8Array(n)),x=>x.toString(16).padStart(2,'0')).join('');
const phone=s=>{let p=String(s).replace(/\D/g,'');if(p.length===12&&p.startsWith('91'))p=p.slice(2);if(!/^[6-9]\d{9}$/.test(p))throw Error('Enter a valid Indian mobile number');return '+91'+p;};
const norm=s=>s.trim().replace(/\s+/g,' ').toLowerCase(); const alias=c=>c.slice(0,24)+'@scyf.invalid';
let roster=[],state='draft',me=null,names=[],unsub=[],rot=0,busy=false;
function msg(s){$('status').textContent=s; $('importstatus').textContent=s} function bind(id,f){$(id).onclick=async()=>{if(busy)return;busy=true;try{await f()}catch(e){msg(e.message)}finally{busy=false}}}
async function list(c){return (await getDocs(collection(db,c))).docs.map(d=>({key:d.id,...d.data()}))}
function button(t,f){let b=document.createElement('button');b.textContent=t;b.onclick=async()=>{if(busy)return;busy=true;try{await f()}catch(e){msg(e.message)}finally{busy=false}};return b}
async function draft(){const d=await getDoc(event);if(d.exists()&&d.data().state!=='draft')throw Error('Roster locked. Reset event first.');}
async function add(n,p,allowDuplicate=false){await draft();n=n.trim();p=phone(p);if(!n)throw Error('Name required');let r=await list('members');if(!allowDuplicate&&r.some(x=>x.phone===p))throw Error('Phone already registered');let c=hex(28),id=alias(c),pid=hex(12);await createUserWithEmailAndPassword(provision,id,c.slice(24));await signOut(provision);await setDoc(ref('members',id),{name:n,phone:p,code:c,pid,target:'',drawn:false});}

// Insert a newcomer into one still-unrevealed edge of the existing permutation.
async function addLate(n,p){
  n=n.trim();p=phone(p);if(!n)throw Error('Name required');
  const baseline=await getDoc(event);if(baseline.data()?.state!=='live')throw Error('Draw must be open');
  const revision=baseline.data().revision??0;
  const current=await list('members');
  if(current.length>=200)throw Error('Maximum 200 participants');
  if(current.some(x=>x.phone===p))throw Error('Phone already registered');
  if(!current.some(x=>!x.drawn))throw Error('Everyone has already spun; no safe late addition is possible');
  if(!confirm('Add '+n+' and change one unrevealed assignment? Completed draws will stay unchanged.'))return;
  const c=hex(28),id=alias(c),pid=hex(12);
  msg('Creating private access code…');
  const credential=await createUserWithEmailAndPassword(provision,id,c.slice(24));
  try{
    await runTransaction(db,async t=>{
      const ev=await t.get(event);
      if(ev.data()?.state!=='live'||(ev.data().revision??0)!==revision)throw Error('Event changed. Refresh and retry.');
      const rows=await Promise.all(current.map(x=>t.get(ref('members',x.key))));
      if(rows.some(x=>!x.exists()))throw Error('Roster changed. Refresh and retry.');
      const r=rows.map(x=>({key:x.id,...x.data()}));
      if(r.some(x=>x.phone===p))throw Error('Phone already registered');
      const ids=new Set(r.map(x=>x.pid));
      if(ids.size!==r.length||new Set(r.map(x=>x.target)).size!==r.length||r.some(x=>!ids.has(x.target)||x.target===x.pid))throw Error('Existing assignments are inconsistent; no changes made');
      const pending=r.filter(x=>!x.drawn);if(!pending.length)throw Error('Everyone has already spun; no safe late addition is possible');
      const donor=pending[random(pending.length)];
      const recipient=await t.get(ref('names',donor.target));
      if(!recipient.exists()||recipient.data().picked!==false)throw Error('Pending assignment is inconsistent; no changes made');
      const newcomer=await t.get(ref('members',id)), newName=await t.get(ref('names',pid));
      if(newcomer.exists()||newName.exists())throw Error('Identifier collision; retry');
      t.update(ref('members',donor.key),{target:pid});
      t.set(ref('members',id),{name:n,phone:p,code:c,pid,target:donor.target,drawn:false});
      t.set(ref('names',pid),{name:n,picked:false});
      t.update(event,{revision:revision+1});
      t.set(ref('lateAudit',pid),{name:n,pid,changedMember:donor.pid,previousTarget:donor.target,at:new Date().toISOString(),by:auth.currentUser.email});
    });
  }catch(e){
    // Never delete credentials if the commit may have succeeded.
    try{const d=await getDoc(ref('members',id));if(!d.exists()&& !d.metadata.fromCache)await deleteUser(credential.user);}catch(cleanup){console.error('Account cleanup could not be confirmed',cleanup)}
    throw e;
  }finally{await signOut(provision);}
  await refresh();msg(n+' added successfully. Completed draws preserved. Use Invite to send the private code.');
}

// Pure planning step: splice out the withdrawn participant, minimizing changed revealed assignments.
function planWithdrawal(r, id, choose=random){
  const leaving=r.find(x=>x.key===id);
  if(!leaving)throw Error('Participant no longer exists');
  if(r.length<3)throw Error('At least two participants must remain');
  const ids=new Set(r.map(x=>x.pid));
  if(ids.size!==r.length||new Set(r.map(x=>x.target)).size!==r.length||r.some(x=>!ids.has(x.target)||x.target===x.pid))throw Error('Existing assignments are inconsistent; no changes made');
  const incoming=r.find(x=>x.target===leaving.pid);
  const changes=[];
  if(incoming.pid!==leaving.target){changes.push({key:incoming.key,target:leaving.target});}
  else {
    // A two-person cycle would otherwise leave the remaining giver with themselves.
    const others=r.filter(x=>x.key!==id&&x.key!==incoming.key);
    const pending=others.filter(x=>!x.drawn);
    const candidates=(pending.length?pending:others).sort((a,b)=>a.key.localeCompare(b.key));
    if(!candidates.length)throw Error('No valid reassignment; at least two participants must remain.');
    const donor=candidates[choose(candidates.length)];
    changes.push({key:incoming.key,target:donor.target},{key:donor.key,target:incoming.pid});
  }
  const remaining=r.filter(x=>x.key!==id).map(x=>({...x,target:changes.find(c=>c.key===x.key)?.target??x.target}));
  const remainingIds=new Set(remaining.map(x=>x.pid));
  if(new Set(remaining.map(x=>x.target)).size!==remaining.length||remaining.some(x=>!remainingIds.has(x.target)||x.target===x.pid))throw Error('No valid reassignment; no changes made');
  const affected=changes.map(c=>({member:r.find(x=>x.key===c.key),target:remaining.find(x=>x.pid===c.target)}));
  return {leaving,incoming,changes,remaining,affected};
}
async function withdrawLate(id){
  const baseline=await getDoc(event);
  if(baseline.data()?.state!=='live')throw Error('Draw must be open');
  const revision=baseline.data().revision??0;
  const current=await list('members');
  const seed=random(4294967296);
  const choose=n=>seed%n;
  const preview=planWithdrawal(current,id,choose);
  const notice=preview.leaving.drawn?' This participant has already seen their recipient. Their assignment will be cancelled; ask them not to buy or deliver a gift.':'';
  const changed=preview.affected.filter(x=>x.member.drawn);
  const detail=changed.map(x=>x.member.name+': '+current.find(y=>y.pid===x.member.target).name+' → '+x.target.name).join('\n');
  if(!confirm('Withdraw '+preview.leaving.name+'?\n'+(changed.length?'WARNING: These completed results will change. Contact affected givers privately before they buy or deliver gifts.\n'+detail:'All remaining completed results stay unchanged.')+'\nUnlisted completed results are preserved; pending results may change.'+notice))return;
  const auditId=hex(16);
  await runTransaction(db,async t=>{
    const ev=await t.get(event);
    if(ev.data()?.state!=='live'||(ev.data().revision??0)!==revision)throw Error('Event changed. Refresh and retry.');
    const rows=await Promise.all(current.map(x=>t.get(ref('members',x.key))));
    if(rows.some(x=>!x.exists()))throw Error('Roster changed. Refresh and retry.');
    const r=rows.map(x=>({key:x.id,...x.data()}));
    const plan=planWithdrawal(r,id,choose);
    const signature=p=>JSON.stringify(p.affected.map(x=>[x.member.key,x.member.target,x.member.drawn,x.target.pid]));
    if(signature(plan)!==signature(preview))throw Error('Assignments changed during confirmation. Refresh and review again.');
    if(plan.leaving.drawn!==preview.leaving.drawn)throw Error('Withdrawing participant has just spun. Refresh and review before confirming again.');
    const nameRows=await Promise.all(r.map(x=>t.get(ref('names',x.pid))));
    const picked=new Set(r.filter(x=>x.drawn).map(x=>x.target));
    if(nameRows.some((x,i)=>!x.exists()||x.data().picked!==picked.has(r[i].pid)))throw Error('Picked status is inconsistent; no changes made');
    const nextPicked=new Set(plan.remaining.filter(x=>x.drawn).map(x=>x.target));
    for(const a of plan.affected){const patch={target:a.target.pid};if(a.member.drawn)patch.replacementNotice='Your recipient changed because a participant withdrew. Please use the updated name below. Contact the organizer if you already arranged a gift.';t.update(ref('members',a.member.key),patch);}
    for(const x of plan.remaining)if(picked.has(x.pid)!==nextPicked.has(x.pid))t.update(ref('names',x.pid),{picked:nextPicked.has(x.pid)});
    t.delete(ref('members',id));
    t.delete(ref('names',plan.leaving.pid));
    t.update(event,{revision:revision+1});
    t.set(ref('lateAudit',auditId),{action:'withdrawal',name:plan.leaving.name,pid:plan.leaving.pid,previousTarget:plan.leaving.target,wasDrawn:plan.leaving.drawn,changes:plan.changes.map(c=>({member:r.find(x=>x.key===c.key).pid,previousTarget:r.find(x=>x.key===c.key).target,newTarget:c.target})),at:new Date().toISOString(),by:auth.currentUser.email});
  });
  await refresh();msg(preview.leaving.name+' withdrawn. Their old login no longer has draw access. '+(changed.length?'Contact these affected givers privately: '+changed.map(x=>x.member.name).join(', ')+'. Use Notify change beside their names.':'All remaining revealed results preserved.'));
}

function showInvite(x){
  if(typeof x.code!=='string'||!/^[a-f0-9]{56}$/.test(x.code))throw Error('This participant has no valid access code. Check their private member record.');
  const text=`Hi ${x.name}! 🎄\n\nJoin SCYF Secret Angel: ${new URL('index.html',location.href)}\n\nName: ${x.name}\nPhone: ${x.phone}\nPrivate code: ${x.code}\n\nKeep this code secret. Happy Christmas!`;
  const dialog=$('inviteDialog'), area=$('inviteText'), status=$('inviteStatus');
  $('inviteTitle').textContent='Private invitation for '+x.name;
  area.value=text;status.textContent='Send only to this participant.';
  $('inviteWhatsApp').href='https://wa.me/'+phone(x.phone).replace(/\D/g,'')+'?text='+encodeURIComponent(text);
  $('inviteCopy').onclick=async()=>{
    try{if(!navigator.clipboard?.writeText)throw Error('Clipboard unavailable');await navigator.clipboard.writeText(text);status.textContent='Invitation copied! Paste it into a private message.';}
    catch(e){area.focus();area.select();area.setSelectionRange(0,area.value.length);status.textContent='Automatic copy unavailable. Use Command+C (Mac), Ctrl+C (Windows), or your phone’s Copy option.';}
  };
  $('inviteClose').onclick=()=>dialog.close();
  dialog.onclose=()=>{area.value='';$('inviteWhatsApp').removeAttribute('href');$('inviteCopy').onclick=null;status.textContent='';};
  dialog.showModal();
}

function showReplacement(x){
  const text=`Hi ${x.name}, a participant has withdrawn from SCYF Secret Angel. Your assigned recipient has changed. Please sign in using your existing private code at ${new URL('index.html',location.href)} to view your updated result. If you already arranged a gift, please contact the organizer privately. Do not share your assignment.`;
  const dialog=$('inviteDialog'),area=$('inviteText'),status=$('inviteStatus');
  $('inviteTitle').textContent='Private replacement notice for '+x.name;area.value=text;status.textContent='Send privately to the affected giver.';
  $('inviteWhatsApp').href='https://wa.me/'+x.phone.replace(/\D/g,'')+'?text='+encodeURIComponent(text);
  $('inviteCopy').onclick=async()=>{try{await navigator.clipboard.writeText(text);status.textContent='Notice copied.'}catch(e){area.focus();area.select();status.textContent='Copy the selected text manually.'}};
  $('inviteClose').onclick=()=>dialog.close();dialog.onclose=()=>{area.value='';$('inviteWhatsApp').removeAttribute('href');$('inviteCopy').onclick=null;status.textContent='';};dialog.showModal();
}
async function refresh(){roster=await list('members');let ev=await getDoc(event);state=ev.exists()?ev.data().state:'draft';$('late').hidden=state!=='live';$('add').hidden=state!=='draft';$('late').disabled=!roster.some(x=>!x.drawn);$('latehint').textContent=state==='live'?'Late additions preserve completed results. Withdrawals preserve unaffected results. If a name was already picked, withdrawal requires confirmation of any changed results and private notification.':state==='closed'?'Draw closed; additions unavailable.':'';let taken=new Set(roster.filter(x=>x.drawn).map(x=>x.target));$('counts').textContent=`${state} | ${roster.length} participants | ${roster.filter(x=>x.drawn).length} drawn | ${roster.filter(x=>!x.drawn).length} pending to draw | ${roster.filter(x=>!taken.has(x.pid)).length} pending to be picked`;let t=document.createElement('table'),h=t.insertRow();for(let s of ['Name','Phone','Recipient','Draw status','Picked?','Actions']){let th=document.createElement('th');th.textContent=s;h.append(th)}for(let x of roster){let row=t.insertRow();for(let s of [x.name,x.phone,roster.find(y=>y.pid===x.target)?.name||'—',x.drawn?'Done':'Pending',taken.has(x.pid)?'Yes':'No'])row.insertCell().textContent=s;let a=row.insertCell();a.append(button('Invite',()=>showInvite(x)));if(x.replacementNotice&&x.drawn)a.append(button('Notify change',()=>showReplacement(x)));if(state==='live'){const w=button('Withdraw',()=>withdrawLate(x.key));w.title='Withdraw participant and review any required replacement assignments';w.className='withdraw';a.append(w)}if(state==='draft'){a.append(button('Edit',async()=>{await draft();let n=prompt('Name',x.name),p=prompt('Phone',x.phone);if(n===null||p===null)return;p=phone(p);if(!n.trim()||(await list('members')).some(y=>y.key!==x.key&&y.phone===p))throw Error('Invalid name or duplicate phone');await setDoc(ref('members',x.key),{name:n.trim(),phone:p},{merge:true});await refresh()}),button('Delete',async()=>{await draft();if(confirm('Remove participant?')){await deleteDoc(ref('members',x.key));await refresh()}}))}}$('table').replaceChildren(t);if(auth.currentUser.email===owner){$('management').hidden=false;let a=await list('admins');$('admins').replaceChildren(...a.map(x=>{let d=document.createElement('p');d.textContent=x.key+' ';d.append(button('Remove',async()=>{await deleteDoc(ref('admins',x.key));await refresh()}));return d}))}}
function random(n){let a=new Uint32Array(1),lim=Math.floor(4294967296/n)*n;do{crypto.getRandomValues(a)}while(a[0]>=lim);return a[0]%n}
function permutation(r){let p;do{p=r.map(x=>x.pid);for(let i=p.length-1;i>0;i--){let j=random(i+1);[p[i],p[j]]=[p[j],p[i]]}}while(p.some((x,i)=>x===r[i].pid));return p}
bind('start',async()=>{await draft();let r=await list('members');if(r.length<2||r.length>200)throw Error('Need 2–200 participants');if(new Set(r.map(x=>x.phone)).size!==r.length)throw Error('Correct duplicate phone numbers first');if(!confirm('Lock roster and generate assignments?'))return;let p=permutation(r),b=writeBatch(db);r.forEach((x,i)=>{b.update(ref('members',x.key),{target:p[i],drawn:false,replacementNotice:''});b.set(ref('names',x.pid),{name:x.name,picked:false})});b.set(event,{state:'live'});await b.commit();await refresh()});
bind('close',async()=>{if(state!=='live')throw Error('Draw not live');await setDoc(event,{state:'closed'});await refresh()});bind('reset',async()=>{if(!confirm('Erase ALL results?'))return;let b=writeBatch(db);for(let x of await list('members'))b.update(ref('members',x.key),{target:'',drawn:false,replacementNotice:''});for(let x of await list('names'))b.delete(ref('names',x.key));b.set(event,{state:'draft'});await b.commit();await refresh()});bind('refresh',refresh);bind('add',async()=>{await add($('newname').value,$('newphone').value);await refresh()});bind('late',async()=>{await addLate($('newname').value,$('newphone').value)});bind('load',async()=>{const btn=$('load');btn.disabled=true;let completed=0;try{msg('Checking roster and Firebase permissions…');await draft();let f=$('import').files[0];if(!f)throw Error('Choose the private roster JSON file first.');let r=JSON.parse(await f.text());if(!Array.isArray(r)||!r.length||r.length>200)throw Error('Invalid roster: expected 1–200 participants');for(const x of r){if(typeof x.name!=='string'||!x.name.trim())throw Error('Invalid participant name');phone(x.phone)}let existing=await list('members');for(let i=0;i<r.length;i++){let x=r[i];btn.textContent=`Importing ${i+1}/${r.length}…`;msg(`Processing ${i+1} of ${r.length}: ${x.name}`);if(!existing.some(y=>norm(y.name)===norm(x.name))){await add(x.name,x.phone,true);existing.push(x)}completed++;}await refresh();msg(`Import complete: ${completed} roster entries processed. Correct duplicate phone numbers before starting.`)}catch(e){console.error('Roster import failed',e);try{await refresh()}catch(refreshError){console.error(refreshError)}msg(`Import stopped after ${completed} entries: ${e.code||''} ${e.message}. Existing members are retained; retry after correcting the error.`)}finally{btn.disabled=false;btn.textContent='Import roster'}});bind('addadmin',async()=>{let e=$('adminemail').value.trim().toLowerCase();if(!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)||e===owner)throw Error('Enter another Google account email');await setDoc(ref('admins',e),{enabled:true});await refresh()});
bind('google',()=>signInWithPopup(auth,new GoogleAuthProvider()));bind('logout',()=>signOut(auth));bind('join',async()=>{let c=$('code').value.trim().toLowerCase();if(!/^[a-f0-9]{56}$/.test(c))throw Error('Invalid access code');let expectedPhone=phone($('phone').value), expectedName=norm($('name').value);let u=await signInWithEmailAndPassword(auth,alias(c),c.slice(24));let d=await getDoc(ref('members',u.user.email));if(!d.exists()||norm(d.data().name)!==expectedName||d.data().phone!==expectedPhone){await signOut(auth);throw Error('Name or phone does not match') }$('code').value='';await showPlayer(u.user.email)});
function stopAngle(i,n){return ((360-(i+.5)*360/n)%360+360)%360}
function alignSaved(){const i=names.findIndex(x=>x.key===me?.target);if(!me?.drawn||i<0)return;const w=$('wheel');w.style.transition='none';rot=stopAngle(i,names.length);w.style.transform=`rotate(${rot}deg)`;void w.offsetWidth;w.style.transition='';}
function paint(){$('replacementNotice').textContent=me?.drawn?me.replacementNotice||'':'';let c=$('wheel'),g=c.getContext('2d'),n=names.length;g.clearRect(0,0,600,600);if(!n)return;names.forEach((x,i)=>{let a=-Math.PI/2+i*2*Math.PI/n,b=a+2*Math.PI/n;g.beginPath();g.moveTo(300,300);g.arc(300,300,290,a,b);g.closePath();g.fillStyle=me?.drawn&&x.key===me.target?'#a77b36':x.picked||x.key===me?.pid?'#52635a':['#a83e47','#28714f','#a77b36','#285d69'][i%4];g.fill();g.strokeStyle='#efcf89';g.stroke();g.save();g.translate(300,300);g.rotate((a+b)/2);g.fillStyle='#fff';g.font=`${n>25?15:21}px system-ui`;g.textAlign='right';g.fillText(x.name,275,5,245);g.restore()});$('names').replaceChildren(...names.map(x=>{let s=document.createElement('span');s.textContent=x.name+' · ';if(x.picked)s.className='picked';return s}));$('spin').disabled=state!=='live'||!me?.target||me.drawn;if(animating)return;if(me?.drawn)$('result').textContent='You are the Secret Angel of: '+(names.find(x=>x.key===me.target)?.name||'');else $('result').textContent=state==='live'?'Ready to spin':'Draw is not open';if(!animating)alignSaved();}
async function showPlayer(id){rot=0;const w=$('wheel');w.style.transition='none';w.style.transform='rotate(0deg)';void w.offsetWidth;w.style.transition='';names=[];unsub.forEach(f=>f());unsub=[];let d=await getDoc(ref('members',id));if(!d.exists())throw Error('Not registered');me=d.data();$('player').hidden=false;$('login').hidden=true;$('welcome').textContent='Welcome, '+me.name;unsub.push(onSnapshot(ref('members',id),s=>{me=s.data();if(!me){$('result').textContent='';$('replacementNotice').textContent='';$('spin').disabled=true;signOut(auth).then(()=>msg('Your participant entry has been removed. Contact the organizer.'));return}if(!animating)paint()},e=>msg(e.message)),onSnapshot(collection(db,'names'),s=>{names=s.docs.map(d=>({key:d.id,...d.data()})).sort((a,b)=>a.name.localeCompare(b.name));if(!animating)paint()},e=>msg(e.message)),onSnapshot(event,s=>{state=s.exists()?s.data().state:'draft';if(!animating)paint()},e=>msg(e.message)));}
let animating=false;bind('spin',async()=>{let id=auth.currentUser.email;animating=true;$('spin').disabled=true;try{const target=await runTransaction(db,async t=>{let ev=await t.get(event);let m=await t.get(ref('members',id));const data=m.data();if(data.drawn)return data.target;if(ev.data()?.state!=='live')throw Error('Draw is not open');let n=await t.get(ref('names',data.target));if(n.data().picked)throw Error('Recipient already picked');t.update(ref('members',id),{drawn:true});t.update(n.ref,{picked:true});return data.target});names= (await list('names')).sort((a,b)=>a.name.localeCompare(b.name));paint();$('spin').disabled=true;let i=names.findIndex(x=>x.key===target);if(i>=0){const w=$('wheel');const a=stopAngle(i,names.length);rot+=1800+(a-rot%360+360)%360;$('result').textContent='Revealing the person you will be a Secret Angel to…';w.style.transform=`rotate(${rot}deg)`;await new Promise(r=>setTimeout(r,3100));}me=(await getDoc(ref('members',id))).data()}finally{animating=false;paint()}});
onAuthStateChanged(auth,async u=>{unsub.forEach(f=>f());unsub=[];$('player').hidden=true;$('admin').hidden=true;$('management').hidden=true;$('login').hidden=!!u;$('logout').hidden=!u;msg('');if(!u)return;try{if(u.providerData.some(p=>p.providerId==='google.com')){if(u.email!==owner&&!(await getDoc(ref('admins',u.email))).exists())throw Error('Not authorized');$('admin').hidden=false;await refresh()}else if($('code').value===''){await showPlayer(u.email)}}catch(e){await signOut(auth);msg(e.message)}});
