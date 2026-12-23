/* EQ Player - converts Hindi between Devanagari and Latin letters (the translator needs Devanagari input).
 * The words stay the same; nothing is translated. Devanagari to Latin follows the spelling closely. Latin to
 * Devanagari is a best guess, because romanised Hindi has no fixed spelling: common words come from a table,
 * the rest from sound rules. */
(function(g){
  'use strict';
  const DEVA=/[\u0900-\u097F]/;

  /* ---------- common words, "roman:देवनागरी"; the first spelling of a word is the one used in Latin ---------- */
  const TABLE=('main:मैं mein:में me:में hai:है hain:हैं ho:हो hoon:हूँ hun:हूँ tha:था thi:थी ke:के ki:की ka:का ko:को se:से '+
    'ne:ने pe:पे par:पर aur:और ya:या toh:तो to:तो hi:ही bhi:भी na:ना naa:ना nahin:नहीं nahi:नहीं nahee:नहीं mat:मत '+
    'kya:क्या kyun:क्यों kyon:क्यों kyu:क्यूँ kab:कब kahan:कहाँ kaise:कैसे kaisa:कैसा kaisi:कैसी kaun:कौन kitna:कितना '+
    'yeh:यह ye:ये woh:वह wo:वो voh:वो is:इस us:उस in:इन un:उन jo:जो jab:जब tab:तब ab:अब abhi:अभी kabhi:कभी sab:सब '+
    'kuch:कुछ koi:कोई phir:फिर fir:फिर bas:बस yun:यूँ yahan:यहाँ wahan:वहाँ jahan:जहाँ tum:तुम tu:तू tera:तेरा '+
    'teri:तेरी tere:तेरे tujhe:तुझे tujh:तुझ tujhko:तुझको tumhe:तुम्हें tumhein:तुम्हें tumse:तुमसे tumko:तुमको '+
    'tumhara:तुम्हारा mera:मेरा meri:मेरी mere:मेरे mujhe:मुझे mujh:मुझ mujhko:मुझको mujhse:मुझसे hum:हम humein:हमें '+
    'hamein:हमें humko:हमको hamara:हमारा apna:अपना apni:अपनी apne:अपने aap:आप dil:दिल pyaar:प्यार pyar:प्यार '+
    'ishq:इश्क़ mohabbat:मोहब्बत zindagi:ज़िंदगी jaan:जान jaana:जाना raat:रात din:दिन baat:बात baatein:बातें '+
    'aankhen:आँखें aankhon:आँखों saath:साथ yaad:याद yaadein:यादें khwaab:ख़्वाब khwab:ख़्वाब duniya:दुनिया '+
    'sapna:सपना sapne:सपने chand:चाँद chaand:चाँद aasman:आसमान hawa:हवा saans:साँस dhadkan:धड़कन lamha:लम्हा '+
    'raha:रहा rahi:रही rahe:रहे rahoon:रहूँ gaya:गया gayi:गई gaye:गए hua:हुआ hui:हुई hue:हुए kar:कर karna:करना '+
    'karke:करके karta:करता karti:करती kiya:किया de:दे dil:दिल diya:दिया do:दो le:ले liya:लिया aa:आ aaja:आजा '+
    'aaj:आज kal:कल ja:जा sun:सुन kahe:कहे kaha:कहा chal:चल ek:एक sang:संग bin:बिन bina:बिना tak:तक liye:लिए '+
    'lagi:लगी laga:लगा lage:लगे hona:होना hota:होता hoti:होती honge:होंगे hoga:होगा hogi:होगी jiya:जिया piya:पिया '+
    'khayal:ख़याल suhana:सुहाना sanam:सनम khushi:ख़ुशी gham:ग़म dard:दर्द nazar:नज़र zara:ज़रा roz:रोज़ khuda:ख़ुदा rabba:रब्बा maula:मौला '+
    'saawan:सावन baarish:बारिश raaste:रास्ते safar:सफ़र manzil:मंज़िल tanha:तन्हा dhoop:धूप chaahat:चाहत').split(' ');
  const toDevaWord=new Map(), toLatinWord=new Map();
  TABLE.forEach(p=>{ const [r,d]=p.split(':'); if(!toDevaWord.has(r)) toDevaWord.set(r,d); const k=d.normalize('NFD'); if(!toLatinWord.has(k)) toLatinWord.set(k,r); });

  /* ---------- Devanagari to Latin ---------- */
  const C={क:'k',ख:'kh',ग:'g',घ:'gh',ङ:'n',च:'ch',छ:'chh',ज:'j',झ:'jh',ञ:'n',ट:'t',ठ:'th',ड:'d',ढ:'dh',ण:'n',त:'t',थ:'th',द:'d',ध:'dh',न:'n',
    प:'p',फ:'ph',ब:'b',भ:'bh',म:'m',य:'y',र:'r',ल:'l',ळ:'l',व:'v',श:'sh',ष:'sh',स:'s',ह:'h'};
  const NUKTA={क:'q',ख:'kh',ग:'gh',ज:'z',ड:'r',ढ:'rh',फ:'f'};
  const V={अ:'a',आ:'aa',इ:'i',ई:'ee',उ:'u',ऊ:'oo',ऋ:'ri',ए:'e',ऐ:'ai',ओ:'o',औ:'au',ऑ:'o',ऍ:'e'};
  const M={'ा':'aa','ि':'i','ी':'ee','ु':'u','ू':'oo','ृ':'ri','े':'e','ै':'ai','ो':'o','ौ':'au','ॉ':'o','ॅ':'e'};
  function latinWord(w){
    const known=toLatinWord.get(w.normalize('NFD'));
    if(known) return known;
    const s=[], ch=[...w.normalize('NFD')];   // syllables: consonant, vowel, nasal or visarga
    for(let i=0;i<ch.length;i++){
      const c=ch[i];
      if(C[c]){
        let base=C[c];
        if(ch[i+1]==='\u093C'){ base=NUKTA[c]||base; i++; }
        const y={c:base,v:'a',inh:true,n:''};
        if(M[ch[i+1]]){ y.v=M[ch[++i]]; y.inh=false; }
        else if(ch[i+1]==='\u094D'){ y.v=''; y.inh=false; i++; }
        s.push(y);
      } else if(V[c]) s.push({c:'',v:V[c],inh:false,n:''});
      else if(c==='ं'||c==='ँ'){ if(s.length) s[s.length-1].n='n'; }
      else if(c==='ः'){ if(s.length) s[s.length-1].n='h'; }
      else if(c!=='\u093C'&&c!=='\u200C'&&c!=='\u200D') s.push({c,v:'',inh:false,n:''});
    }
    // The unwritten "a" is silent at the end of a word, and in the middle between two sounded syllables (करता, kar-ta).
    const last=s[s.length-1];
    if(s.length>1&&last.inh&&!last.n&&s[s.length-2].v) last.v='';
    for(let i=s.length-2;i>0;i--){
      const y=s[i], nx=s[i+1];
      if(y.inh&&!y.n&&s[i-1].v&&nx.c&&nx.v) y.v='';
    }
    return s.map((y,i)=>{
      let v=y.v;
      if(i===s.length-1&&!y.n&&s.length>1) v=v==='aa'?'a':v==='ee'?'i':v==='oo'?'u':v;
      let n=y.n;
      if(n==='n'&&s[i+1]&&/^(p|b|m)/.test(s[i+1].c)) n='m';
      return y.c+v+n;
    }).join('');
  }

  /* ---------- Latin to Devanagari ---------- */
  const RC={chh:'छ',ksh:'क्ष',kh:'ख',gh:'घ',ch:'च',jh:'झ',th:'थ',dh:'ध',ph:'फ',bh:'भ',sh:'श',k:'क',g:'ग',j:'ज',t:'त',d:'द',n:'न',p:'प',b:'ब',m:'म',
    y:'य',r:'र',l:'ल',v:'व',w:'व',s:'स',h:'ह',z:'ज़',f:'फ़',q:'क़',c:'क',x:'क्स'};
  const RV={aa:['आ','ा'],ai:['ऐ','ै'],au:['औ','ौ'],ee:['ई','ी'],ii:['ई','ी'],oo:['ऊ','ू'],uu:['ऊ','ू'],ei:['ए','े'],a:['अ',''],i:['इ','ि'],u:['उ','ु'],e:['ए','े'],o:['ओ','ो']};
  const TOKEN=/chh|ksh|kh|gh|ch|jh|th|dh|ph|bh|sh|aa|ai|au|ee|ii|oo|uu|ei|[a-z]/g;
  function devaWord(w){
    const low=w.toLowerCase(), known=toDevaWord.get(low);
    if(known) return known;
    const t=low.match(TOKEN)||[];
    let out='', prev='';   // prev: the consonant still waiting for its vowel
    for(let i=0;i<t.length;i++){
      const k=t[i], end=i===t.length-1;
      if(RV[k]){
        let v=k;
        if(end&&t.length>1) v=k==='a'?'aa':k==='i'?'ee':k==='u'?'oo':k;   // tera, meri
        out+=prev?RV[v][1]:RV[v][0];
        prev='';
      } else if(RC[k]){
        if(k==='n'&&out&&t[i+1]&&RC[t[i+1]]&&!/^[nyrh]$/.test(t[i+1])){ out+='ं'; prev=''; continue; }
        // Join consonants only where Hindi usually does; otherwise there is a silent "a" between them.
        if(prev&&(k===prev||k==='r'||k==='y'||(prev==='s'&&/^(t|th|k|p|n|m)$/.test(k))||(prev==='sh'&&k==='q'))) out+='्';
        out+=RC[k]; prev=k;
      }
    }
    return out;
  }

  /* ---------- lines and whole songs ---------- */
  // Words that are common in romanised Hindi and are not also English words.
  const HINDI=new Set(('hai hain hoon mein nahin nahi kya kyun kyon tum tera teri tere tujhe mera meri mere mujhe dil pyaar pyar ishq aur '+
    'toh bhi yeh woh kuch koi phir zindagi raha rahi rahe gaya gayi hua hui jaana jaan saath yaad kabhi abhi sapne aankhen kahan kaise').split(' '));
  const ENGLISH=new Set('the you and i my your is are was of in on it that this with for be we me to do don not no all love oh so'.split(' '));
  const words=s=>s.toLowerCase().match(/[a-z]+/g)||[];
  const lineIsEnglish=s=>{ const w=words(s); let en=0,hi=0; w.forEach(x=>{ if(ENGLISH.has(x)) en++; if(HINDI.has(x)) hi++; }); return en>0&&en>hi&&en*3>=w.length; };
  // 'hi' (Devanagari), 'en' (romanised Hindi, shown in Latin letters) or null (not Hindi: there is nothing to switch).
  function detect(texts){
    const all=texts.join('\n');
    if(DEVA.test(all)) return 'hi';
    const w=words(all), n=w.reduce((a,x)=>a+(HINDI.has(x)?1:0),0);
    return n>=2&&n>=w.length*0.12?'en':null;
  }
  function convert(text,to){
    if(to==='en') return text.replace(/[\u0900-\u0963\u0971-\u097F\u200C\u200D]+/g,latinWord).replace(/[।॥]/g,'.')
      .replace(/[०-९]/g,d=>String(d.charCodeAt(0)-0x0966)).replace(/^([a-z])/,c=>c.toUpperCase());
    if(to==='hi'&&!lineIsEnglish(text)) return text.replace(/[A-Za-z]+/g,devaWord);
    return text;
  }
  g.LyricsTranslit={detect,convert};
})(typeof window!=='undefined'?window:globalThis);
