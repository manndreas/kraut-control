// KrautControl Frontend Bundle (TypeScript + Lit + esbuild). Edit frontend/src/ and run `npm run build`.
import{c as dt}from"./chunk-V4ZSCX22.js";import{a as z}from"./chunk-2NQ4UAQC.js";import{a as nt,b as S}from"./chunk-HLYVLVRL.js";import{b as ct}from"./chunk-OSRKNLE2.js";import{h as st}from"./chunk-JQB23QI3.js";import"./chunk-SDJOXVMN.js";import{a as lt,b,e as Z}from"./chunk-E4O6RPTL.js";var H=class extends nt{};H.directiveName="unsafeSVG",H.resultType=2;var V=ct(H);function ht(e,h){let{ox:s,oy:i,len:t,halfW:r,angleDeg:u,teeth:k,bend:m}=e,p=.21,f=.11,j=u*Math.PI/180,C=Math.sin(j),c=Math.cos(j),$=1.12/2.54,_=$**1.12*(1-$)**1.42,a=d=>d<=0||d>=1?0:r*(d**1.12*(1-d)**1.42)/_,A=d=>m*d**1.7,o=(d,g)=>{let G=g*t,M=d+A(g),Q=s+G*C+M*c,O=i-G*c+M*C;return`${Q.toFixed(2)} ${O.toFixed(2)}`},L=.17,T=.87,v=(T-L)/k,P=o(a(.06)*.75,.05),F=o(a(.12)*.92,.11),l=o(a(L)*(1-f*.6),L),n=[`M${o(0,0)}`,`C${P} ${F} ${l}`],x=[`M${l}`],Y=[`M${o(0,0)}`,`C${P} ${F} ${l}`],et=[];for(let d=0;d<k;d++){let g=L+d*v,G=g+v,M=g+v*.74,Q=1-.18*(d/Math.max(1,k-1)),O=a(M)*(1+p*Q),I=a(G)*(1-f*Q),E=g+v*.36,J=a(E)*(1+p*.42*Q),B=`Q${o(J,E)} ${o(O,M)} L${o(I,G)}`;n.push(B),x.push(B),Y.push(B);let R=Math.max(.09,g-v*.36),D=M-v*.08,it=a((R+D)*.5)*.36,K=Math.min(a(D)*.72,I*.86);if(K>.65){let at=(R+D)*.52;et.push(`M${o(0,R)} Q${o(it,at)} ${o(K,D)}`,`M${o(0,R)} Q${o(-it,at)} ${o(-K,D)}`)}}let U=o(a(.93)*.95,.93),q=o(0,1);n.push(`Q${U} ${q}`),x.push(`Q${U} ${q}`),Y.push(`Q${U} ${q}`,`Q${o(0,.52)} ${o(0,0)} Z`);let ft=a(T)*(1-f*.82),rt=`Q${o(-a(.93)*.95,.93)} ${o(-ft,T)}`;n.push(rt),x.push(rt);for(let d=k-1;d>=0;d--){let g=L+d*v,G=g+v*.74,M=1-.18*(d/Math.max(1,k-1)),Q=a(G)*(1+p*M),O=d===0?.6:1-.18*((d-1)/Math.max(1,k-1)),I=a(g)*(1-f*O),E=g+v*.36,J=a(E)*(1+p*.42*M),B=`L${o(-Q,G)} Q${o(-J,E)} ${o(-I,g)}`;n.push(B),x.push(B)}n.push(`C${o(-a(.12)*.92,.11)} ${o(-a(.06)*.75,.05)} ${o(0,0)} Z`);let ot=d=>{let g=Math.max(2.6,a(d)*1.45);return`M${o(-g,d)} Q${o(0,d-.025)} ${o(g,d)} L${o(g*.65,1.03)} L${o(-g*.65,1.03)} Z`};return{bladePath:n.join(" "),marginPath:x.join(" "),halfShadePath:Y.join(" "),midribPath:`M${o(0,.02)} Q${o(0,.5)} ${o(0,.94)}`,lateralPath:et.join(" "),tipYellowPath:ot(.81),tipBrownPath:ot(.875),isBasal:h}}var X=[{ox:58.5,oy:73.4,len:21,halfW:3.3,angleDeg:-116,teeth:2,bend:-1.4},{ox:61.5,oy:73.4,len:21,halfW:3.3,angleDeg:116,teeth:2,bend:1.4},{ox:58.6,oy:72.4,len:43.5,halfW:6.4,angleDeg:-75,teeth:4,bend:-2},{ox:61.4,oy:72.4,len:43.5,halfW:6.4,angleDeg:75,teeth:4,bend:2},{ox:59.2,oy:71.8,len:55.5,halfW:7.9,angleDeg:-37.5,teeth:5,bend:-1.5},{ox:60.8,oy:71.8,len:55.5,halfW:7.9,angleDeg:37.5,teeth:5,bend:1.5},{ox:60,oy:71.5,len:63.5,halfW:9,angleDeg:0,teeth:6,bend:0}].map((e,h)=>ht(e,h<2));function y(e){let{g:h}=e,s=e.veinWidth??1.1,i=e.lateralWidth??.55,t=e.lateralOpacity??.62,r=e.petioleColor??e.stroke,u=e.shadeOpacity??.11,k=X.map((c,$)=>`<clipPath id="${h}-c${$}"><path d="${c.bladePath}"/></clipPath>`).join(""),m=e.clippedExtra?`<clipPath id="${h}-all">${X.map(c=>`<path d="${c.bladePath}"/>`).join("")}</clipPath>`:"",p=`<defs>${k}${m}${e.defs??""}</defs>`,f=X.map((c,$)=>{let _=c.isBasal?s*.7:s,a=c.isBasal?i*.72:i,A=e.marginBurn?`<path d="${c.marginPath}" fill="none" stroke="${e.marginBurn.outer}" stroke-width="${(c.isBasal?e.marginBurn.outerW*.72:e.marginBurn.outerW).toFixed(2)}" stroke-linejoin="round" stroke-linecap="round" opacity="0.92"/><path d="${c.marginPath}" fill="none" stroke="${e.marginBurn.inner}" stroke-width="${(c.isBasal?e.marginBurn.innerW*.72:e.marginBurn.innerW).toFixed(2)}" stroke-linejoin="round" stroke-linecap="round" opacity="0.9"/>`:"",o=e.tipBurn?`<path d="${c.tipYellowPath}" fill="${e.tipBurn.halo}" opacity="0.92"/><path d="${c.tipBrownPath}" fill="${e.tipBurn.scorch}" opacity="0.96"/>`:"";return`<g><path d="${c.bladePath}" fill="${e.fill}"/><g clip-path="url(#${h}-c${$})"><path d="${c.halfShadePath}" fill="#0c2612" opacity="${u}"/>${A}<path d="${c.midribPath}" stroke="${e.veinColor}" stroke-width="${_.toFixed(2)}" stroke-linecap="round" fill="none" opacity="0.92"/><path d="${c.lateralPath}" stroke="${e.veinColor}" stroke-width="${a.toFixed(2)}" stroke-linecap="round" fill="none" opacity="${t}"/>${o}</g><path d="${c.bladePath}" fill="none" stroke="${e.stroke}" stroke-width="0.95" stroke-linejoin="round"/></g>`}).join(""),j=e.clippedExtra?`<g clip-path="url(#${h}-all)">${e.clippedExtra}</g>`:"",C=`<path d="M58.7 71.5 Q59.6 80.5 58.6 89.8 L60.6 89.8 Q61.2 80.5 61.3 71.5 Z" fill="${r}"/>`;return`${p}${e.underlay??""}${C}${f}${j}${e.extra??""}`}function w(e,h,s,i,t,r,u="#194a21"){return`<path d="${["M0 0",`Q${(i*.85).toFixed(2)} ${(-s*.22).toFixed(2)} ${(i*1.05).toFixed(2)} ${(-s*.38).toFixed(2)}`,`L${(i*.76).toFixed(2)} ${(-s*.42).toFixed(2)}`,`Q${(i*.95).toFixed(2)} ${(-s*.58).toFixed(2)} ${(i*.82).toFixed(2)} ${(-s*.72).toFixed(2)}`,`L${(i*.52).toFixed(2)} ${(-s*.74).toFixed(2)}`,`Q${(i*.32).toFixed(2)} ${(-s*.88).toFixed(2)} 0 ${(-s).toFixed(2)}`,`Q${(-i*.32).toFixed(2)} ${(-s*.88).toFixed(2)} ${(-i*.52).toFixed(2)} ${(-s*.74).toFixed(2)}`,`L${(-i*.82).toFixed(2)} ${(-s*.72).toFixed(2)}`,`Q${(-i*.95).toFixed(2)} ${(-s*.58).toFixed(2)} ${(-i*.76).toFixed(2)} ${(-s*.42).toFixed(2)}`,`L${(-i*1.05).toFixed(2)} ${(-s*.38).toFixed(2)}`,`Q${(-i*.85).toFixed(2)} ${(-s*.22).toFixed(2)} 0 0 Z`].join(" ")}" transform="translate(${e}, ${h}) rotate(${t})" fill="${r}" stroke="${u}" stroke-width="0.85" stroke-linejoin="round"/>`}function tt(e){return`<linearGradient id="${e}-cola-body" x1="20%" y1="0%" x2="80%" y2="100%">
    <stop offset="0%" stop-color="#64bf70"/><stop offset="52%" stop-color="#459950"/><stop offset="100%" stop-color="#2e7338"/>
  </linearGradient>
  <linearGradient id="${e}-cola-top" x1="20%" y1="0%" x2="80%" y2="100%">
    <stop offset="0%" stop-color="#74cc7f"/><stop offset="100%" stop-color="#4aa156"/>
  </linearGradient>`}function W(e,h,s,i,t={}){let r=t.pistils??!0;if(t.muted)return`<g transform="translate(${h}, ${s}) scale(${i})">
      ${w(-3.2,9.2,13.5,2.6,-56,"#7b9e66","#456137")}
      ${w(3.2,9.2,13.5,2.6,56,"#73965f","#456137")}
      <g stroke="#456137" stroke-width="0.8" stroke-linejoin="round">
        <path d="M-0.5 11.0 C-7.8 11.0 -10.2 5.6 -8.4 -0.6 C-6.8 -5.4 -2.5 -6.6 0 -3.0 Z" fill="#82a66c"/>
        <path d="M0.5 11.0 C7.8 11.0 10.2 5.6 8.4 -0.6 C6.8 -5.4 2.5 -6.6 0 -3.0 Z" fill="#7a9e64"/>
        <path d="M-0.5 3.2 C-6.6 2.4 -8.0 -3.5 -5.8 -9.2 C-4.0 -13.2 -0.8 -13.2 0.8 -8.8 Z" fill="#8fb378"/>
        <path d="M0.5 3.2 C6.6 2.4 8.0 -3.5 5.8 -9.2 C4.0 -13.2 0.8 -13.2 -0.8 -8.8 Z" fill="#86aa70"/>
        <path d="M0 11.2 C-5.0 11.2 -6.0 5.2 -3.6 -0.2 C-1.8 -4.4 1.8 -4.4 3.6 -0.2 C6.0 5.2 5.0 11.2 0 11.2 Z" fill="#8cb076"/>
        <path d="M0 -17.6 C3.6 -13.8 4.8 -8.0 3.0 -3.4 C1.4 0.2 -1.4 0.2 -3.0 -3.4 C-4.8 -8.0 -3.6 -13.8 0 -17.6 Z" fill="#9bc084"/>
      </g>
    </g>`;let u=r?`<g stroke="#d97720" stroke-width="0.95" stroke-linecap="round" fill="none">
        <path d="M0 -16.2 Q-2.0 -19.6 -4.6 -20.3"/>
        <path d="M0 -16.0 Q2.4 -18.8 4.8 -18.4"/>
        <path d="M-4.6 -8.0 Q-7.8 -10.0 -10.0 -9.3"/>
        <path d="M4.8 -7.8 Q8.0 -9.5 10.0 -8.5"/>
        <path d="M-7.2 1.0 Q-10.2 0.2 -11.6 1.5"/>
        <path d="M7.2 1.4 Q10.2 0.6 11.4 1.9"/>
      </g>`:"";return`<g transform="translate(${h}, ${s}) scale(${i})">
    ${w(-3.5,9.2,14.5,2.8,-58,"#2f7a3b")}
    ${w(3.5,9.2,14.5,2.8,58,"#2a7036")}
    ${w(-4.5,1.5,11.5,2.2,-46,"#398c46")}
    ${w(4.5,1.5,11.5,2.2,46,"#338240")}
    ${u}
    <g stroke="#215c2a" stroke-width="0.75" stroke-linejoin="round">
      <path d="M-0.5 11.0 C-7.8 11.0 -10.2 5.6 -8.4 -0.6 C-6.8 -5.4 -2.5 -6.6 0 -3.0 Z" fill="#3b8f48"/>
      <path d="M0.5 11.0 C7.8 11.0 10.2 5.6 8.4 -0.6 C6.8 -5.4 2.5 -6.6 0 -3.0 Z" fill="#348340"/>
      <path d="M-0.5 3.2 C-6.6 2.4 -8.0 -3.5 -5.8 -9.2 C-4.0 -13.2 -0.8 -13.2 0.8 -8.8 Z" fill="#4aa357"/>
      <path d="M0.5 3.2 C6.6 2.4 8.0 -3.5 5.8 -9.2 C4.0 -13.2 0.8 -13.2 -0.8 -8.8 Z" fill="#41964d"/>
      <path d="M0 11.2 C-5.0 11.2 -6.0 5.2 -3.6 -0.2 C-1.8 -4.4 1.8 -4.4 3.6 -0.2 C6.0 5.2 5.0 11.2 0 11.2 Z" fill="url(#${e}-cola-body)"/>
      <path d="M0 -17.6 C3.6 -13.8 4.8 -8.0 3.0 -3.4 C1.4 0.2 -1.4 0.2 -3.0 -3.4 C-4.8 -8.0 -3.6 -13.8 0 -17.6 Z" fill="url(#${e}-cola-top)"/>
    </g>
  </g>`}function pt(e){let h="#2d9c58",s="rgba(45, 156, 88, 0.22)",i="#788b7f",t=e==="lower"||e==="whole"?h:i,r=e==="upper"||e==="whole"?h:i,u=e==="flowers"||e==="whole"?"#d99824":i,k=e==="whole"?h:i,m="";return e==="lower"?m=`<ellipse cx="24" cy="39.5" rx="20.5" ry="7.8" fill="${s}"/>`:e==="upper"?m=`<ellipse cx="24" cy="24.5" rx="18" ry="7.2" fill="${s}"/>`:e==="flowers"?m='<ellipse cx="24" cy="11.5" rx="9.5" ry="9.5" fill="rgba(217, 152, 36, 0.24)"/>':e==="whole"&&(m=`<ellipse cx="24" cy="28.5" rx="20.5" ry="22" fill="${s}"/>`),`
    <svg class="zone-svg" viewBox="0 0 48 64" width="44" height="58" aria-hidden="true">
      ${m}
      <path d="M14 51.5 L16.2 60.5 Q16.5 61.5 17.5 61.5 H30.5 Q31.5 61.5 31.8 60.5 L34 51.5 Z" fill="none" stroke="${i}" stroke-width="1.45" stroke-linejoin="round"/>
      <path d="M12.2 49.8 H35.8 Q36.6 49.8 36.6 50.8 Q36.6 51.8 35.8 51.8 H12.2 Q11.4 51.8 11.4 50.8 Q11.4 49.8 12.2 49.8 Z" fill="none" stroke="${i}" stroke-width="1.35" stroke-linejoin="round"/>
      <path d="M24 49.8 V15.5" stroke="${k}" stroke-width="1.9" stroke-linecap="round"/>
      <path d="M24 39.5 L16 36 M24 39.5 L32 36 M24 25.5 L17 22.5 M24 25.5 L31 22.5" stroke="${k}" stroke-width="1.1" stroke-linecap="round"/>
      <path d="M21 15.2 C18.5 14.8 17 13.4 16.4 11.8 C18.5 12 20 12.8 21.4 14 Z M27 15.2 C29.5 14.8 31 13.4 31.6 11.8 C29.5 12 28 12.8 26.6 14 Z" fill="${u}" opacity="0.82"/>
      <path d="M23.8 16.4 C20 16.4 18.8 13.4 19.8 10.2 C20.6 7.8 22.8 7.2 24 9.2 Z M24.2 16.4 C28 16.4 29.2 13.4 28.2 10.2 C27.4 7.8 25.2 7.2 24 9.2 Z" fill="${u}" opacity="0.88"/>
      <path d="M24 3.6 C26.2 6 26.8 9.2 25.6 11.8 C24.8 13.6 23.2 13.6 22.4 11.8 C21.2 9.2 21.8 6 24 3.6 Z M24 16.5 C21.4 16.5 20.8 13.4 22.2 10.6 C23.2 8.4 24.8 8.4 25.8 10.6 C27.2 13.4 26.6 16.5 24 16.5 Z" fill="${u}"/>
      <path d="M22.8 25 C17.5 21 11.8 20.4 7.4 23.2 C10.4 24.4 11.8 24.6 12.6 25.0 C9.6 26.0 8.8 27.4 11.2 28.0 C15.2 28.2 19.4 27.2 22.8 25 Z" fill="${r}"/>
      <path d="M25.2 25 C30.5 21 36.2 20.4 40.6 23.2 C37.6 24.4 36.2 24.6 35.4 25.0 C38.4 26.0 39.2 27.4 36.8 28.0 C32.8 28.2 28.6 27.2 25.2 25 Z" fill="${r}"/>
      <path d="M22.8 39.2 C16.2 34.4 9.5 34.8 4.4 39.2 C7.8 40.2 9.4 40.4 10.6 40.8 C7.4 42.2 6.8 44.0 9.8 44.4 C14.6 44.6 19.2 42.6 22.8 39.2 Z" fill="${t}"/>
      <path d="M25.2 39.2 C31.8 34.4 38.5 34.8 43.6 39.2 C40.2 40.2 38.6 40.4 37.4 40.8 C40.6 42.2 41.2 44.0 38.2 44.4 C33.4 44.6 28.8 42.6 25.2 39.2 Z" fill="${t}"/>
      ${e==="pests"?`<circle cx="32.5" cy="33.5" r="9.2" fill="rgba(217, 79, 75, 0.14)" stroke="#d94f4b" stroke-width="1.5"/>
         <circle cx="32.5" cy="33.5" r="7.1" fill="none" stroke="rgba(217, 79, 75, 0.35)" stroke-width="0.7" stroke-dasharray="1.8 1.4"/>
         <line x1="39.2" y1="40.2" x2="44.8" y2="45.8" stroke="#d94f4b" stroke-width="2.2" stroke-linecap="round"/>
         <circle cx="30.5" cy="31.8" r="1.35" fill="#d94f4b"/>
         <circle cx="35.0" cy="35.4" r="1.15" fill="#d94f4b"/>
         <circle cx="29.8" cy="36.6" r="0.95" fill="#d94f4b"/>`:""}
    </svg>
  `}function N(e,h=""){let s=String(e||"").replace(/[^a-z0-9_-]/gi,""),i=String(h||"").replace(/[^a-z0-9_-]/gi,""),t=i?`fg-${s}-${i}`:`fg-${s}`,r="";switch(e){case"n_def":r=y({g:t,defs:`<radialGradient id="${t}-bg" cx="50%" cy="76%" r="74%">
          <stop offset="0%" stop-color="#a5bc47"/>
          <stop offset="48%" stop-color="#d8cd4a"/>
          <stop offset="100%" stop-color="#f2e46c"/>
        </radialGradient>`,fill:`url(#${t}-bg)`,stroke:"#857c24",veinColor:"#a89d34",petioleColor:"#8c8730",veinWidth:1.05,lateralOpacity:.52,shadeOpacity:.08});break;case"mg_def":r=y({g:t,defs:`<radialGradient id="${t}-bg" cx="50%" cy="68%" r="66%">
          <stop offset="0%" stop-color="#8ec049"/>
          <stop offset="46%" stop-color="#e3c844"/>
          <stop offset="85%" stop-color="#e8b832"/>
          <stop offset="100%" stop-color="#d49a28"/>
        </radialGradient>`,fill:`url(#${t}-bg)`,stroke:"#296933",veinColor:"#1b6a2c",petioleColor:"#2b6c35",veinWidth:1.85,lateralWidth:1,lateralOpacity:.94,shadeOpacity:.08});break;case"k_def":r=y({g:t,defs:`<radialGradient id="${t}-bg" cx="50%" cy="68%" r="58%">
          <stop offset="0%" stop-color="#3b9149"/>
          <stop offset="68%" stop-color="#539e50"/>
          <stop offset="90%" stop-color="#bfa43a"/>
          <stop offset="100%" stop-color="#b87826"/>
        </radialGradient>`,fill:`url(#${t}-bg)`,stroke:"#6b3116",veinColor:"#24612e",petioleColor:"#2b6934",marginBurn:{outer:"#e6ba3a",outerW:4.4,inner:"#9e3b14",innerW:2.1}});break;case"p_def":r=y({g:t,defs:`<linearGradient id="${t}-bg" x1="15%" y1="0%" x2="85%" y2="100%">
          <stop offset="0%" stop-color="#327564"/>
          <stop offset="55%" stop-color="#2a6355"/>
          <stop offset="100%" stop-color="#1f4c43"/>
        </linearGradient>
        <radialGradient id="${t}-anth" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stop-color="#914a8a" stop-opacity="0.9"/>
          <stop offset="65%" stop-color="#6e3a73" stop-opacity="0.65"/>
          <stop offset="100%" stop-color="#4e2c57" stop-opacity="0"/>
        </radialGradient>`,fill:`url(#${t}-bg)`,stroke:"#1d423b",veinColor:"#784280",petioleColor:"#8c4a82",veinWidth:1.25,lateralOpacity:.72,clippedExtra:`<g>
          <ellipse cx="59" cy="36" rx="6.8" ry="8.2" transform="rotate(-6 59 36)" fill="url(#${t}-anth)"/>
          <ellipse cx="43" cy="48" rx="6.4" ry="4.5" transform="rotate(-34 43 48)" fill="url(#${t}-anth)"/>
          <ellipse cx="77" cy="47" rx="6.6" ry="4.6" transform="rotate(32 77 47)" fill="url(#${t}-anth)"/>
          <ellipse cx="32" cy="64" rx="5.6" ry="3.5" fill="#8f5342" opacity="0.65"/>
          <ellipse cx="87" cy="63" rx="5.8" ry="3.6" fill="#8f5342" opacity="0.65"/>
        </g>`});break;case"ca_def":r=y({g:t,defs:`<linearGradient id="${t}-bg" x1="20%" y1="0%" x2="80%" y2="100%">
          <stop offset="0%" stop-color="#55aa5a"/>
          <stop offset="55%" stop-color="#428f4b"/>
          <stop offset="100%" stop-color="#31733b"/>
        </linearGradient>`,fill:`url(#${t}-bg)`,stroke:"#215228",veinColor:"#286431",petioleColor:"#255b2d",clippedExtra:`<g>
          <circle cx="58" cy="30" r="3.6" fill="#e6cf4c" opacity="0.62"/><circle cx="58" cy="30" r="2.2" fill="#8c3614"/>
          <circle cx="62.5" cy="44" r="3.3" fill="#e6cf4c" opacity="0.58"/><circle cx="62.5" cy="44" r="2.0" fill="#7a2c10"/>
          <circle cx="57" cy="54" r="2.6" fill="#e6cf4c" opacity="0.55"/><circle cx="57" cy="54" r="1.5" fill="#8f3816"/>
          <circle cx="44" cy="48" r="3.5" fill="#e6cf4c" opacity="0.6"/><circle cx="44" cy="48" r="2.1" fill="#963b18"/>
          <circle cx="38" cy="39" r="2.5" fill="#e6cf4c" opacity="0.55"/><circle cx="38" cy="39" r="1.5" fill="#7d2f12"/>
          <circle cx="76" cy="45" r="3.4" fill="#e6cf4c" opacity="0.6"/><circle cx="76" cy="45" r="2.0" fill="#8c3614"/>
          <circle cx="82" cy="39" r="2.4" fill="#e6cf4c" opacity="0.55"/><circle cx="82" cy="39" r="1.4" fill="#7a2c10"/>
          <circle cx="33" cy="65" r="2.9" fill="#e6cf4c" opacity="0.56"/><circle cx="33" cy="65" r="1.7" fill="#7d2f12"/>
          <circle cx="87" cy="64" r="3.0" fill="#e6cf4c" opacity="0.56"/><circle cx="87" cy="64" r="1.8" fill="#943b18"/>
        </g>`});break;case"fe_lock":r=y({g:t,defs:`<radialGradient id="${t}-bg" cx="50%" cy="66%" r="68%">
          <stop offset="0%" stop-color="#fbf272"/>
          <stop offset="65%" stop-color="#f5e34c"/>
          <stop offset="100%" stop-color="#e5cc34"/>
        </radialGradient>`,fill:`url(#${t}-bg)`,stroke:"#1c6b2d",veinColor:"#146627",petioleColor:"#1f6b2e",veinWidth:1.9,lateralWidth:1.05,lateralOpacity:.96,shadeOpacity:.06});break;case"s_def":r=y({g:t,defs:`<radialGradient id="${t}-bg" cx="50%" cy="72%" r="64%">
          <stop offset="0%" stop-color="#f4f06c"/>
          <stop offset="48%" stop-color="#d8e858"/>
          <stop offset="82%" stop-color="#98c958"/>
          <stop offset="100%" stop-color="#69ab52"/>
        </radialGradient>`,fill:`url(#${t}-bg)`,stroke:"#5c802b",veinColor:"#a8bd44",petioleColor:"#8ea83e",veinWidth:1.05,lateralOpacity:.58,shadeOpacity:.08});break;case"ph_fluct":r=y({g:t,defs:`<linearGradient id="${t}-bg" x1="15%" y1="0%" x2="85%" y2="100%">
          <stop offset="0%" stop-color="#5ca457"/>
          <stop offset="100%" stop-color="#3c7d42"/>
        </linearGradient>`,fill:`url(#${t}-bg)`,stroke:"#26542a",veinColor:"#285d2e",petioleColor:"#27582c",clippedExtra:`<g>
          <path d="M54 24 Q64 26 63.5 40 Q54 39 54 24 Z" fill="#e5b836" opacity="0.88"/>
          <path d="M37 41 Q49 41 48 53 Q37 52 37 41 Z" fill="#9e431a" opacity="0.82"/>
          <path d="M71 40 Q84 38 83 51 Q71 53 71 40 Z" fill="#e5b836" opacity="0.85"/>
          <ellipse cx="62" cy="54" rx="3.8" ry="3.2" fill="#823514" opacity="0.86"/>
          <path d="M24 61 Q36 58 37 68 Q26 70 24 61 Z" fill="#c97b28" opacity="0.82"/>
          <ellipse cx="83" cy="65" rx="4.6" ry="2.8" fill="#8c3b18" opacity="0.78"/>
        </g>`});break;case"ec_burn":r=y({g:t,defs:`<linearGradient id="${t}-bg" x1="20%" y1="0%" x2="80%" y2="100%">
          <stop offset="0%" stop-color="#378a44"/>
          <stop offset="55%" stop-color="#2a7337"/>
          <stop offset="100%" stop-color="#1f5c2b"/>
        </linearGradient>`,fill:`url(#${t}-bg)`,stroke:"#184721",veinColor:"#1f592a",petioleColor:"#1c5025",tipBurn:{halo:"#e5bf3a",scorch:"#823110"}});break;case"pm":r=y({g:t,defs:`<linearGradient id="${t}-bg" x1="20%" y1="0%" x2="80%" y2="100%">
          <stop offset="0%" stop-color="#4ea35a"/>
          <stop offset="55%" stop-color="#3a8446"/>
          <stop offset="100%" stop-color="#2c6b37"/>
        </linearGradient>
        <radialGradient id="${t}-pm" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stop-color="#ffffff" stop-opacity="0.96"/>
          <stop offset="48%" stop-color="#f3f8f4" stop-opacity="0.86"/>
          <stop offset="80%" stop-color="#e3ece5" stop-opacity="0.38"/>
          <stop offset="100%" stop-color="#dce6de" stop-opacity="0"/>
        </radialGradient>`,fill:`url(#${t}-bg)`,stroke:"#1d4b25",veinColor:"#255d2e",petioleColor:"#215329",clippedExtra:`<g>
          <ellipse cx="59" cy="34" rx="7.6" ry="5.8" transform="rotate(-8 59 34)" fill="url(#${t}-pm)"/>
          <ellipse cx="62" cy="40" rx="5.2" ry="4.0" fill="url(#${t}-pm)"/>
          <ellipse cx="43.5" cy="48.5" rx="7.2" ry="4.8" transform="rotate(-38 43.5 48.5)" fill="url(#${t}-pm)"/>
          <ellipse cx="77" cy="46" rx="7.4" ry="4.9" transform="rotate(36 77 46)" fill="url(#${t}-pm)"/>
          <ellipse cx="33" cy="65.5" rx="6.6" ry="3.8" transform="rotate(-14 33 65.5)" fill="url(#${t}-pm)"/>
          <ellipse cx="86.5" cy="65.5" rx="6.0" ry="3.5" transform="rotate(14 86.5 65.5)" fill="url(#${t}-pm)"/>
          <g fill="#ffffff" opacity="0.86">
            <circle cx="58.5" cy="33.2" r="1.3"/><circle cx="61.6" cy="35.6" r="0.85"/><circle cx="56.4" cy="36.2" r="0.75"/><circle cx="62.2" cy="40.2" r="0.95"/>
            <circle cx="42.8" cy="48.0" r="1.2"/><circle cx="45.2" cy="50.0" r="0.8"/><circle cx="40.8" cy="45.8" r="0.7"/>
            <circle cx="76.5" cy="45.5" r="1.25"/><circle cx="79.2" cy="47.2" r="0.8"/><circle cx="74.4" cy="47.6" r="0.7"/>
            <circle cx="32.6" cy="65.2" r="1.05"/><circle cx="35.2" cy="66.2" r="0.7"/>
            <circle cx="86.2" cy="65.3" r="1.0"/><circle cx="88.6" cy="66.2" r="0.65"/>
          </g>
        </g>`});break;case"mites":r=y({g:t,defs:`<linearGradient id="${t}-bg" x1="20%" y1="0%" x2="80%" y2="100%">
          <stop offset="0%" stop-color="#4e9c57"/>
          <stop offset="100%" stop-color="#35793f"/>
        </linearGradient>`,fill:`url(#${t}-bg)`,stroke:"#1f5027",veinColor:"#276130",petioleColor:"#22572b",clippedExtra:`<g fill="#f7eb82" opacity="0.92">
          <circle cx="57.5" cy="27" r="1.0"/><circle cx="61.8" cy="30.5" r="1.1"/><circle cx="58.2" cy="35" r="0.95"/><circle cx="62.4" cy="39.5" r="1.05"/><circle cx="57.8" cy="44" r="0.9"/><circle cx="61.5" cy="48.5" r="1.0"/>
          <circle cx="43.5" cy="45" r="1.05"/><circle cx="47.5" cy="50" r="1.1"/><circle cx="41.5" cy="50" r="0.95"/><circle cx="46" cy="55" r="0.9"/>
          <circle cx="74.5" cy="45" r="1.05"/><circle cx="78.5" cy="49.5" r="1.1"/><circle cx="73" cy="51.5" r="0.95"/>
          <circle cx="34" cy="65" r="1.0"/><circle cx="38.5" cy="66.5" r="0.9"/><circle cx="85" cy="65" r="1.0"/><circle cx="81" cy="66.5" r="0.85"/>
        </g>`,extra:`<g stroke="#eef5f0" stroke-width="0.7" opacity="0.88" fill="none">
          <path d="M46 61 Q60 55 74 61"/><path d="M48 65.5 Q60 60.5 72 65.5"/>
          <path d="M51 55.5 Q60 62 69 67.5 M69 55.5 Q60 62 51 67.5"/>
          <path d="M54 53 L60 67 L66 53"/>
        </g>
        <g transform="translate(91, 6)">
          <circle cx="11" cy="11" r="9.8" fill="#f4faf5" stroke="#256130" stroke-width="1.35"/>
          <circle cx="11" cy="11" r="7.9" fill="none" stroke="#b9d6bf" stroke-width="0.65" stroke-dasharray="1.8 1.5"/>
          <ellipse cx="11" cy="11.7" rx="3.0" ry="3.7" fill="#d1792c" stroke="#7d4314" stroke-width="0.55"/>
          <circle cx="9.8" cy="10.8" r="0.85" fill="#4a240a"/><circle cx="12.2" cy="10.8" r="0.85" fill="#4a240a"/>
          <path d="M8.2 9.4 L5.5 7.5 M8.0 11.1 L5.0 10.9 M8.2 12.9 L5.5 14.7 M9.0 14.4 L6.9 16.4 M13.8 9.4 L16.5 7.5 M14.0 11.1 L17.0 10.9 M13.8 12.9 L16.5 14.7 M13.0 14.4 L15.1 16.4" stroke="#7d4314" stroke-width="0.8" stroke-linecap="round"/>
        </g>`});break;case"thrips":r=y({g:t,defs:`<linearGradient id="${t}-bg" x1="20%" y1="0%" x2="80%" y2="100%">
          <stop offset="0%" stop-color="#4c9a55"/>
          <stop offset="100%" stop-color="#33763c"/>
        </linearGradient>`,fill:`url(#${t}-bg)`,stroke:"#1f5027",veinColor:"#265f2f",petioleColor:"#22562a",clippedExtra:`<g>
          <path d="M56.8 25 Q62.8 31 58.2 40 Q63.6 46 59 54 M38.5 43.5 Q46 47 48.2 55.5 M76 42.5 Q81 48 74.2 55.5 M30.5 64.5 Q37 64 41.5 67.8" stroke="#dce8f0" stroke-width="2.5" stroke-linecap="round" fill="none" opacity="0.84"/>
          <path d="M56.8 25 Q62.8 31 58.2 40 Q63.6 46 59 54 M38.5 43.5 Q46 47 48.2 55.5 M76 42.5 Q81 48 74.2 55.5" stroke="#ffffff" stroke-width="0.9" stroke-linecap="round" fill="none" opacity="0.68"/>
          <g fill="#1c2328">
            <circle cx="59.2" cy="30.5" r="0.9"/><circle cx="61.2" cy="43.5" r="0.95"/><circle cx="58.4" cy="51.5" r="0.85"/>
            <circle cx="44.5" cy="49.5" r="0.9"/><circle cx="77.2" cy="48.5" r="0.9"/><circle cx="35.5" cy="65" r="0.8"/>
          </g>
        </g>`,extra:`<g transform="translate(91, 6)">
          <circle cx="11" cy="11" r="9.8" fill="#f4faf5" stroke="#256130" stroke-width="1.35"/>
          <circle cx="11" cy="11" r="7.9" fill="none" stroke="#b9d6bf" stroke-width="0.65" stroke-dasharray="1.8 1.5"/>
          <g transform="rotate(28 11 11)">
            <ellipse cx="11" cy="11.5" rx="1.4" ry="5.0" fill="#cfa938" stroke="#755b12" stroke-width="0.65"/>
            <circle cx="11" cy="6.8" r="1.1" fill="#b89228" stroke="#755b12" stroke-width="0.5"/>
            <path d="M10.2 5.9 L9.1 4.4 M11.8 5.9 L12.9 4.4" stroke="#755b12" stroke-width="0.65" stroke-linecap="round"/>
            <path d="M9.8 9.6 L7.5 8.8 M12.2 9.6 L14.5 8.8 M9.8 12.1 L7.7 12.9 M12.2 12.1 L14.3 12.9" stroke="#755b12" stroke-width="0.6" stroke-linecap="round"/>
          </g>
        </g>`});break;case"aphids":r=y({g:t,defs:`<linearGradient id="${t}-bg" x1="20%" y1="0%" x2="80%" y2="100%">
          <stop offset="0%" stop-color="#50a059"/>
          <stop offset="100%" stop-color="#367c41"/>
        </linearGradient>
        <radialGradient id="${t}-dew" cx="35%" cy="32%" r="65%">
          <stop offset="0%" stop-color="#ffffff" stop-opacity="0.95"/>
          <stop offset="55%" stop-color="#cdeeff" stop-opacity="0.88"/>
          <stop offset="100%" stop-color="#7ec4eb" stop-opacity="0.72"/>
        </radialGradient>`,fill:`url(#${t}-bg)`,stroke:"#215429",veinColor:"#286431",petioleColor:"#24592c",extra:`<g fill="#b9e649" stroke="#3c691b" stroke-width="0.7">
          <ellipse cx="59.5" cy="59.5" rx="2.1" ry="2.9"/><ellipse cx="64.2" cy="64.5" rx="2.0" ry="2.7"/><ellipse cx="55.2" cy="65.8" rx="2.0" ry="2.7"/><ellipse cx="60.8" cy="52.5" rx="1.85" ry="2.5"/><ellipse cx="58.4" cy="75.5" rx="1.75" ry="2.35"/>
        </g>
        <path d="M58.6 56.8 L56.8 54.8 M60.4 56.8 L62.2 54.8 M63.4 61.9 L61.8 60.1 M65.0 61.9 L66.6 60.1 M54.4 63.2 L52.8 61.4 M56.0 63.2 L57.6 61.4" stroke="#3c691b" stroke-width="0.65" stroke-linecap="round"/>
        <path d="M74 47 C77 50.5 77.5 54 74 55.2 C70.5 54 71 50.5 74 47 Z" fill="url(#${t}-dew)" stroke="#6fb0d9" stroke-width="0.65"/>
        <circle cx="73.2" cy="51.2" r="0.75" fill="#ffffff" opacity="0.9"/>`});break;case"whiteflies":r=y({g:t,defs:`<linearGradient id="${t}-bg" x1="20%" y1="0%" x2="80%" y2="100%">
          <stop offset="0%" stop-color="#4e9e57"/>
          <stop offset="100%" stop-color="#357a3f"/>
        </linearGradient>`,fill:`url(#${t}-bg)`,stroke:"#215429",veinColor:"#286431",petioleColor:"#24592c",clippedExtra:`<g fill="#e6f296" opacity="0.62">
          <circle cx="58" cy="36" r="1.1"/><circle cx="62" cy="43" r="1.0"/><circle cx="44" cy="49" r="1.0"/><circle cx="77" cy="48" r="1.0"/>
        </g>`,extra:`<g>
          <g transform="translate(86, 19) rotate(-18)">
            <path d="M0 0 C4.5 -6.2 10.8 -5.0 10.6 0.6 C7.8 2.8 3.2 2.2 0 0 Z M0 0 C4.5 6.2 10.8 5.0 10.6 -0.6 C7.8 -2.8 3.2 -2.2 0 0 Z" fill="#ffffff" stroke="#728799" stroke-width="0.75" stroke-linejoin="round"/>
            <ellipse cx="0.6" cy="0" rx="1.7" ry="0.95" fill="#f0dc68"/>
          </g>
          <g transform="translate(26, 21) rotate(196)">
            <path d="M0 0 C4.3 -5.8 10.2 -4.6 10.0 0.6 C7.2 2.5 3.0 2.0 0 0 Z M0 0 C4.3 5.8 10.2 4.6 10.0 -0.6 C7.2 -2.5 3.0 -2.0 0 0 Z" fill="#ffffff" stroke="#728799" stroke-width="0.75" stroke-linejoin="round"/>
            <ellipse cx="0.6" cy="0" rx="1.6" ry="0.9" fill="#f0dc68"/>
          </g>
          <g transform="translate(97, 39) rotate(12)">
            <path d="M0 0 C3.8 -5.3 9.2 -4.2 9.0 0.5 C6.6 2.2 2.7 1.8 0 0 Z M0 0 C3.8 5.3 9.2 4.2 9.0 -0.5 C6.6 -2.2 2.7 -1.8 0 0 Z" fill="#ffffff" stroke="#728799" stroke-width="0.7" stroke-linejoin="round"/>
            <ellipse cx="0.5" cy="0" rx="1.5" ry="0.85" fill="#f0dc68"/>
          </g>
          <g transform="translate(19, 43) rotate(168)">
            <path d="M0 0 C3.6 -5.0 8.6 -3.9 8.5 0.5 C6.2 2.0 2.5 1.6 0 0 Z M0 0 C3.6 5.0 8.6 3.9 8.5 -0.5 C6.2 -2.0 2.5 -1.6 0 0 Z" fill="#ffffff" stroke="#728799" stroke-width="0.7" stroke-linejoin="round"/>
            <ellipse cx="0.5" cy="0" rx="1.45" ry="0.8" fill="#f0dc68"/>
          </g>
        </g>`});break;case"broad_mites":r=`<defs>
        <linearGradient id="${t}-sh" x1="10%" y1="0%" x2="90%" y2="100%">
          <stop offset="0%" stop-color="#3f914e"/><stop offset="48%" stop-color="#7c6c2b"/><stop offset="100%" stop-color="#5c431d"/>
        </linearGradient>
        <linearGradient id="${t}-lf" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#51a35b"/><stop offset="100%" stop-color="#2e6e38"/>
        </linearGradient>
        <radialGradient id="${t}-lens" cx="35%" cy="30%" r="70%">
          <stop offset="0%" stop-color="#ffffff"/><stop offset="70%" stop-color="#eaf4ec"/><stop offset="100%" stop-color="#d4e7d8"/>
        </radialGradient>
      </defs>
      <path d="M47 87 Q48 66 47 46" stroke="#22572a" stroke-width="2.6" stroke-linecap="round" fill="none"/>
      <path d="M47 68 C31 64 20 51 24 41 C31 45 39 52 47 63 Z" fill="url(#${t}-lf)" stroke="#1d4d25" stroke-width="1.15" stroke-linejoin="round"/>
      <path d="M46 65 Q35 56 26 44" stroke="#22592b" stroke-width="0.8" stroke-linecap="round" fill="none" opacity="0.7"/>
      <path d="M47 71 C37 54 39 30 53 16 C61 28 65 47 54 71 Z" fill="url(#${t}-sh)" stroke="#2c3d1e" stroke-width="1.2" stroke-linejoin="round"/>
      <path d="M47 55 C35 44 29 31 35 23 C43 29 48 39 51 51 Z" fill="#826b2a" stroke="#3f3314" stroke-width="1.1" stroke-linejoin="round"/>
      <path d="M51 52 C57 42 62 34 60 25 C55 31 51 39 49 48" fill="#6d5a24" stroke="#3b2f12" stroke-width="1.0" stroke-linejoin="round"/>
      <path d="M49 36 Q52 28 53 22" stroke="#d9d198" stroke-width="0.85" stroke-linecap="round" fill="none" opacity="0.55"/>
      <line x1="93" y1="45" x2="106" y2="58" stroke="#1e4f28" stroke-width="4.2" stroke-linecap="round"/>
      <line x1="93" y1="45" x2="106" y2="58" stroke="#3a7a46" stroke-width="2.0" stroke-linecap="round"/>
      <circle cx="82" cy="34" r="15.5" fill="url(#${t}-lens)" stroke="#235c2e" stroke-width="2.0"/>
      <circle cx="82" cy="34" r="12.6" fill="none" stroke="#9ec2a6" stroke-width="0.8" stroke-dasharray="2 1.8"/>
      <ellipse cx="82" cy="29.5" rx="4.2" ry="2.8" fill="#e0be53" stroke="#856c18" stroke-width="0.8"/>
      <path d="M78.4 28.5 L76.2 27.5 M78.2 30.2 L76.0 30.8 M85.6 28.5 L87.8 27.5 M85.8 30.2 L88.0 30.8" stroke="#856c18" stroke-width="0.65" stroke-linecap="round"/>
      <ellipse cx="81" cy="28.6" rx="1.4" ry="0.7" fill="#fff7d6" opacity="0.75"/>
      <text x="82" y="42.5" text-anchor="middle" font-family="system-ui, sans-serif" font-size="8.5" font-weight="700" fill="#1b4d24">60\xD7</text>`;break;case"light_stress":r=`<defs>
        <linearGradient id="${t}-beam" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stop-color="#f7c844" stop-opacity="0.34"/>
          <stop offset="100%" stop-color="#f7c844" stop-opacity="0"/>
        </linearGradient>
        <linearGradient id="${t}-lf-l" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#7bbf59"/><stop offset="50%" stop-color="#489851"/><stop offset="100%" stop-color="#2c6d35"/>
        </linearGradient>
        <linearGradient id="${t}-lf-r" x1="0%" y1="50%" x2="100%" y2="15%">
          <stop offset="0%" stop-color="#55a358"/><stop offset="48%" stop-color="#ded85d"/><stop offset="85%" stop-color="#f7f2a8"/><stop offset="100%" stop-color="#fffce0"/>
        </linearGradient>
      </defs>
      <polygon points="34,13 86,13 102,52 18,52" fill="url(#${t}-beam)"/>
      <rect x="31" y="7" width="58" height="6" rx="3" fill="#46545f" stroke="#27323b" stroke-width="1"/>
      <rect x="36" y="11.5" width="48" height="2" rx="1" fill="#f7c844"/>
      <g stroke="#f0b429" stroke-width="1.5" stroke-linecap="round" opacity="0.85">
        <line x1="41" y1="16" x2="36" y2="27"/><line x1="54" y1="16" x2="52" y2="28"/><line x1="66" y1="16" x2="68" y2="28"/><line x1="79" y1="16" x2="84" y2="27"/>
      </g>
      <path d="M58.8 88 Q59.6 70 59.2 52 L60.8 52 Q61.2 70 61.2 88 Z" fill="#255d2d"/>
      <path d="M60 58 C43 65 26 54 18 33 C25 40 31 44 37 47 C45 50 53 51 60 49 Z" fill="url(#${t}-lf-l)" stroke="#215228" stroke-width="1.15" stroke-linejoin="round"/>
      <path d="M18 33 C24 44 36 53 58 54" stroke="#205227" stroke-width="0.9" fill="none" opacity="0.65"/>
      <path d="M22 39 L26 40 L25 44 L31 45 L31 49 L38 49" stroke="#215228" stroke-width="0.85" fill="none" stroke-linejoin="round" opacity="0.7"/>
      <path d="M60 58 C77 65 94 54 102 33 C95 40 89 44 83 47 C75 50 67 51 60 49 Z" fill="url(#${t}-lf-r)" stroke="#8a7f24" stroke-width="1.15" stroke-linejoin="round"/>
      <path d="M102 33 C96 44 84 53 62 54" stroke="#7c7524" stroke-width="0.9" fill="none" opacity="0.6"/>
      <path d="M98 39 L94 40 L95 44 L89 45 L89 49 L82 49" stroke="#9c9338" stroke-width="0.85" fill="none" stroke-linejoin="round" opacity="0.48"/>
      <path d="M60 50 C56 41 57 34 60 28 C63 34 64 41 60 50 Z" fill="#82bd5c" stroke="#2d6631" stroke-width="1.0"/>`;break;case"n_tox":r=`<defs>
        <linearGradient id="${t}-claw" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stop-color="#277d3b"/><stop offset="55%" stop-color="#195e29"/><stop offset="100%" stop-color="#103f1c"/>
        </linearGradient>
      </defs>
      <path d="M58.6 88 L59 38 L61 38 L61.4 88 Z" fill="#1c5729"/>
      <path d="M60 44 C42 34 20 39 17 70 C21 57 29 52 38 53 C46 53 53 53 60 51 Z" fill="url(#${t}-claw)" stroke="#0e2f15" stroke-width="1.2" stroke-linejoin="round"/>
      <path d="M60 44 C78 34 100 39 103 70 C99 57 91 52 82 53 C74 53 67 53 60 51 Z" fill="url(#${t}-claw)" stroke="#0e2f15" stroke-width="1.2" stroke-linejoin="round"/>
      <path d="M58 47 C43 40 27 44 21 63 M62 47 C77 40 93 44 99 63" stroke="#10401c" stroke-width="0.9" fill="none" opacity="0.75"/>
      <path d="M32 43 Q44 39 53 43 M67 43 Q76 39 88 43" stroke="#8ce09e" stroke-width="1.4" stroke-linecap="round" fill="none" opacity="0.55"/>
      <path d="M60 39 C54 27 56 18 60 12 C64 18 66 27 60 39 Z" fill="url(#${t}-claw)" stroke="#0e2f15" stroke-width="1.15" stroke-linejoin="round"/>
      <path d="M58.6 24 Q59.5 19 60.4 16" stroke="#8ce09e" stroke-width="1.0" stroke-linecap="round" fill="none" opacity="0.5"/>
      <path d="M59 56 C46 54 35 61 33 77 C39 67 46 64 59 62 Z" fill="#1a5c2a" stroke="#0e2f15" stroke-width="1.05" opacity="0.9"/>
      <path d="M61 56 C74 54 85 61 87 77 C81 67 74 64 61 62 Z" fill="#1a5c2a" stroke="#0e2f15" stroke-width="1.05" opacity="0.9"/>`;break;case"wind_burn":r=`<defs>
        <linearGradient id="${t}-lf" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#53a45c"/><stop offset="100%" stop-color="#2e7238"/>
        </linearGradient>
      </defs>
      <g stroke="#2980b9" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" fill="none">
        <path d="M10 31 H34 C38 31 38 25 33 25 C30 25 29 27.5 31 29"/>
        <path d="M8 46 H38 C42 46 42 40 37 40 C34.5 40 33.5 42 35 43.5"/>
        <path d="M13 61 H34 C37.5 61 37.5 66 33 66 C30.5 66 29.8 64.2 31.2 63"/>
      </g>
      <path d="M65 88 Q66 62 71 31" stroke="#255d2c" stroke-width="2.6" stroke-linecap="round" fill="none"/>
      <path d="M70 40 C85 33 99 35 107 42 C96 47 83 47 69 47 Z" fill="url(#${t}-lf)" stroke="#1e4f26" stroke-width="1.15" stroke-linejoin="round"/>
      <path d="M70 43 Q86 39 102 42" stroke="#22592a" stroke-width="0.8" fill="none" opacity="0.7"/>
      <path d="M68 44 C51 39 42 52 48 70 C52 57 58 54 68 53 Z" fill="#32753b" stroke="#194520" stroke-width="1.2" stroke-linejoin="round"/>
      <path d="M66 47 C54 47 48 54 49 64" stroke="#1c4d23" stroke-width="0.8" fill="none" opacity="0.7"/>
      <path d="M67 57 C84 52 97 58 103 68 C91 66 79 64 67 63 Z" fill="url(#${t}-lf)" stroke="#1e4f26" stroke-width="1.15" stroke-linejoin="round"/>
      <path d="M68 60 Q84 58 98 65" stroke="#22592a" stroke-width="0.8" fill="none" opacity="0.7"/>
      <path d="M71 32 C74 22 80 18 84 19 C81 25 77 30 71 34 Z" fill="#52a35a" stroke="#1e4f26" stroke-width="1.05"/>`;break;case"overwater":r=`<defs>
        <linearGradient id="${t}-pot" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stop-color="#3f6c8c"/><stop offset="100%" stop-color="#25445c"/>
        </linearGradient>
        <linearGradient id="${t}-lf" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stop-color="#489652"/><stop offset="100%" stop-color="#296632"/>
        </linearGradient>
      </defs>
      <path d="M33 63 L37 88 Q37.5 89.5 39 89.5 H81 Q82.5 89.5 83 88 L87 63 Z" fill="url(#${t}-pot)" stroke="#1b3447" stroke-width="1.25" stroke-linejoin="round"/>
      <rect x="30" y="59.5" width="60" height="5.2" rx="2.4" fill="#4e80a3" stroke="#1b3447" stroke-width="1.15"/>
      <path d="M39 73 Q46 69.5 53 73 T67 73 T81 73" stroke="#94d8ff" stroke-width="1.7" fill="none" stroke-linecap="round"/>
      <path d="M42 80.5 Q49 77.5 56 80.5 T70 80.5 T78 80.5" stroke="#94d8ff" stroke-width="1.25" fill="none" opacity="0.72" stroke-linecap="round"/>
      <path d="M23 60 C25.2 63 25.2 66 23 67 C20.8 66 20.8 63 23 60 Z M97 60 C99.2 63 99.2 66 97 67 C94.8 66 94.8 63 97 60 Z" fill="#70c0f0" stroke="#2c6f9c" stroke-width="0.75"/>
      <path d="M58.8 59.5 V26.5 H61.2 V59.5 Z" fill="#245c2c"/>
      <path d="M60 33 C41 21 22 36 24 58 C32 45 45 40 60 43 Z" fill="url(#${t}-lf)" stroke="#1b4a22" stroke-width="1.2" stroke-linejoin="round"/>
      <path d="M60 33 C79 21 98 36 96 58 C88 45 75 40 60 43 Z" fill="url(#${t}-lf)" stroke="#1b4a22" stroke-width="1.2" stroke-linejoin="round"/>
      <path d="M58 37 C44 30 31 38 27 52 M62 37 C76 30 89 38 93 52" stroke="#1f5427" stroke-width="0.85" fill="none" opacity="0.65"/>
      <path d="M60 27 C55.5 19 57 13 60 10 C63 13 64.5 19 60 27 Z" fill="#4fa058" stroke="#1b4a22" stroke-width="1.1"/>`;break;case"underwater":r=`<defs>
        <linearGradient id="${t}-pot" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stop-color="#cca97e"/><stop offset="100%" stop-color="#a88459"/>
        </linearGradient>
        <linearGradient id="${t}-lf" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stop-color="#96ba73"/><stop offset="100%" stop-color="#6b8f4d"/>
        </linearGradient>
      </defs>
      <path d="M33 63 L37 88 Q37.5 89.5 39 89.5 H81 Q82.5 89.5 83 88 L87 63 Z" fill="url(#${t}-pot)" stroke="#6e5130" stroke-width="1.25" stroke-linejoin="round"/>
      <rect x="30" y="59.5" width="60" height="5.2" rx="2.4" fill="#d9b98f" stroke="#6e5130" stroke-width="1.15"/>
      <path d="M44 68 L48 75 L45 82 M48 75 L54 78 M68 69 L72 76 L76 73 M72 76 L70 83" stroke="#694b28" stroke-width="1.0" fill="none" stroke-linecap="round" stroke-linejoin="round" opacity="0.78"/>
      <path d="M60 59.5 Q59 45 61.8 34.5 Q64.2 31.2 66.8 33.2" stroke="#5c7d48" stroke-width="2.2" fill="none" stroke-linecap="round"/>
      <path d="M62 35 C47 41 35 52 29 66 C39 56 49 49 61 44 Z" fill="url(#${t}-lf)" stroke="#486634" stroke-width="1.15" stroke-linejoin="round"/>
      <path d="M62 35 C76 42 86 52 90 66 C80 56 71 49 61 44 Z" fill="url(#${t}-lf)" stroke="#486634" stroke-width="1.15" stroke-linejoin="round"/>
      <path d="M60 47 C50 52 43 60 39 69 C47 61 53 56 60 52 Z" fill="#89ad68" stroke="#486634" stroke-width="1.05" stroke-linejoin="round"/>
      <path d="M60 47 C70 52 76 60 80 69 C72 61 66 56 60 52 Z" fill="#89ad68" stroke="#486634" stroke-width="1.05" stroke-linejoin="round"/>`;break;case"pythium":r=`<defs>
        <linearGradient id="${t}-soil" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stop-color="#574233"/><stop offset="100%" stop-color="#36271d"/>
        </linearGradient>
        <linearGradient id="${t}-lf" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stop-color="#b4c96b"/><stop offset="100%" stop-color="#839e4d"/>
        </linearGradient>
      </defs>
      <rect x="26" y="51" width="68" height="38" rx="6" fill="url(#${t}-soil)" stroke="#261b14" stroke-width="1.25"/>
      <path d="M27 56 H93" stroke="#6e5440" stroke-width="1.2" opacity="0.6"/>
      <path d="M60 51 V18" stroke="#5b7f48" stroke-width="2.4" stroke-linecap="round"/>
      <path d="M60 25 C44 31 33 40 31 48 C42 42 51 36 60 32 Z" fill="url(#${t}-lf)" stroke="#4f6930" stroke-width="1.15" stroke-linejoin="round"/>
      <path d="M60 25 C76 31 87 40 89 48 C78 42 69 36 60 32 Z" fill="url(#${t}-lf)" stroke="#4f6930" stroke-width="1.15" stroke-linejoin="round"/>
      <path d="M60 20 C56 14 58 10 60 8 C62 10 64 14 60 20 Z" fill="#a8bf62" stroke="#4f6930" stroke-width="1.0"/>
      <g stroke="#8a4b21" stroke-width="2.6" stroke-linecap="round" fill="none">
        <path d="M60 52 C53 62 45 71 40 84"/><path d="M60 52 C58 65 62 75 56 85"/><path d="M60 52 C67 62 75 72 80 84"/>
      </g>
      <g stroke="#592d11" stroke-width="1.4" stroke-linecap="round" fill="none">
        <path d="M51 65 L44 71 M69 66 L76 72 M59 71 L65 78 M47 75 L49 82 M73 75 L70 82"/>
      </g>
      <g fill="#6b3716" opacity="0.72">
        <circle cx="40" cy="84" r="1.7"/><circle cx="56" cy="85" r="1.8"/><circle cx="80" cy="84" r="1.7"/>
      </g>`;break;case"damping_off":r=`<defs>
        <linearGradient id="${t}-wet" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stop-color="#3e6175"/><stop offset="100%" stop-color="#284252"/>
        </linearGradient>
        <linearGradient id="${t}-cot" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#7cd17b"/><stop offset="100%" stop-color="#47964d"/>
        </linearGradient>
      </defs>
      <rect x="20" y="63" width="80" height="26" rx="5" fill="url(#${t}-wet)" stroke="#1d3340" stroke-width="1.25"/>
      <path d="M28 71 Q44 68 60 71 T92 71" stroke="#89c8eb" stroke-width="1.3" fill="none" opacity="0.65" stroke-linecap="round"/>
      <path d="M33 79 Q48 76.5 64 79 T86 79" stroke="#89c8eb" stroke-width="1.0" fill="none" opacity="0.45" stroke-linecap="round"/>
      <path d="M52 63 L52 54" stroke="#6e3315" stroke-width="1.25" stroke-linecap="round"/>
      <ellipse cx="52" cy="56.5" rx="2.1" ry="2.8" fill="#7d3714" stroke="#4a1e08" stroke-width="0.7"/>
      <path d="M52 54.5 C64 41 78 40 90 46" stroke="#4e9e53" stroke-width="2.4" fill="none" stroke-linecap="round"/>
      <ellipse cx="92" cy="41.5" rx="9" ry="4.2" transform="rotate(-18 92 41.5)" fill="url(#${t}-cot)" stroke="#235c2a" stroke-width="1.05"/>
      <ellipse cx="93" cy="50.5" rx="8.4" ry="3.8" transform="rotate(16 93 50.5)" fill="url(#${t}-cot)" stroke="#235c2a" stroke-width="1.05"/>
      <path d="M88 46 Q94 42 98 40 M88 47 Q94 50 98 52" stroke="#25632d" stroke-width="0.7" fill="none" opacity="0.65"/>`;break;case"botrytis":r=`<defs>
        ${tt(t)}
        <linearGradient id="${t}-rot-core" x1="25%" y1="0%" x2="75%" y2="100%">
          <stop offset="0%" stop-color="#87786a"/>
          <stop offset="55%" stop-color="#695c50"/>
          <stop offset="100%" stop-color="#4a3f36"/>
        </linearGradient>
        <linearGradient id="${t}-rot-side" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#7c6e60"/>
          <stop offset="100%" stop-color="#52463c"/>
        </linearGradient>
        <linearGradient id="${t}-rot-blend" x1="0%" y1="45%" x2="100%" y2="55%">
          <stop offset="0%" stop-color="#489952"/>
          <stop offset="58%" stop-color="#657c52"/>
          <stop offset="100%" stop-color="#736658"/>
        </linearGradient>
        <radialGradient id="${t}-fuzz" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stop-color="#c9c4bc" stop-opacity="0.92"/>
          <stop offset="58%" stop-color="#b3ada4" stop-opacity="0.68"/>
          <stop offset="100%" stop-color="#968f86" stop-opacity="0"/>
        </radialGradient>
      </defs>
      <path d="M56.4 72 V90 H59.6 V72 Z" fill="#235428"/>
      <g transform="translate(58, 48) scale(2.02)">
        <!-- Healthy left sugar leaves -->
        ${w(-3.5,9.2,14.5,2.8,-58,"#2f7a3b")}
        ${w(-4.5,1.5,11.5,2.2,-46,"#398c46")}
        <!-- Lower right sugar leaf dulling, upper right sugar leaf dead yellow-tan & pulling loose -->
        ${w(3.5,9.2,14,2.7,58,"#4c6b3a","#2b4222")}
        ${w(5.9,.2,13.8,2.5,62,"#dec04e","#876d18")}
        <!-- Healthy amber pistils on unaffected left/top bracts -->
        <g stroke="#d97720" stroke-width="0.9" stroke-linecap="round" fill="none">
          <path d="M0 -16.2 Q-2.0 -19.6 -4.6 -20.3"/>
          <path d="M-4.6 -8.0 Q-7.8 -10.0 -10.0 -9.3"/>
          <path d="M-7.2 1.0 Q-10.2 0.2 -11.6 1.5"/>
        </g>
        <!-- Shriveled dark-brown pistils on rotted right side -->
        <g stroke="#6b523d" stroke-width="0.85" stroke-linecap="round" fill="none">
          <path d="M4.8 -7.4 Q7.4 -8.4 8.8 -6.8"/>
          <path d="M7.2 1.6 Q9.4 2.4 9.9 4.2"/>
        </g>
        <!-- Nested Bract Cone: healthy left/top, necrotic grey-brown inner core & right bracts -->
        <g stroke-width="0.75" stroke-linejoin="round">
          <path d="M-0.5 11.0 C-7.8 11.0 -10.2 5.6 -8.4 -0.6 C-6.8 -5.4 -2.5 -6.6 0 -3.0 Z" fill="#3b8f48" stroke="#215c2a"/>
          <path d="M0.5 11.0 C7.8 11.0 10.2 5.6 8.4 -0.6 C6.8 -5.4 2.5 -6.6 0 -3.0 Z" fill="url(#${t}-rot-side)" stroke="#423830"/>
          <path d="M-0.5 3.2 C-6.6 2.4 -8.0 -3.5 -5.8 -9.2 C-4.0 -13.2 -0.8 -13.2 0.8 -8.8 Z" fill="url(#${t}-rot-blend)" stroke="#2c5730"/>
          <path d="M0.5 3.2 C6.6 2.4 8.0 -3.5 5.8 -9.2 C4.0 -13.2 0.8 -13.2 -0.8 -8.8 Z" fill="url(#${t}-rot-core)" stroke="#423830"/>
          <path d="M0 11.2 C-5.0 11.2 -6.0 5.2 -3.6 -0.2 C-1.8 -4.4 1.8 -4.4 3.6 -0.2 C6.0 5.2 5.0 11.2 0 11.2 Z" fill="url(#${t}-rot-core)" stroke="#423830"/>
        </g>
        <!-- Soft matte ash-grey Botrytis mold tufts growing from the damp inner bract seams -->
        <g>
          <circle cx="2.7" cy="-1.2" r="4.1" fill="url(#${t}-fuzz)"/>
          <circle cx="4.8" cy="1.7" r="3.6" fill="url(#${t}-fuzz)"/>
          <circle cx="1.2" cy="3.0" r="3.4" fill="url(#${t}-fuzz)"/>
          <circle cx="3.8" cy="-4.6" r="2.8" fill="url(#${t}-fuzz)"/>
          <circle cx="2.9" cy="5.2" r="2.6" fill="url(#${t}-fuzz)"/>
          <g fill="#cbc6be" opacity="0.52">
            <circle cx="2.4" cy="-1.3" r="0.55"/>
            <circle cx="4.3" cy="0.9" r="0.5"/>
            <circle cx="1.5" cy="2.7" r="0.52"/>
            <circle cx="3.5" cy="3.6" r="0.48"/>
            <circle cx="4.7" cy="-3.3" r="0.45"/>
            <circle cx="5.5" cy="2.5" r="0.42"/>
          </g>
        </g>
        <!-- Healthy crisp green top bract sits cleanly in front of the rotted core -->
        <path d="M0 -17.6 C3.6 -13.8 4.8 -8.0 3.0 -3.4 C1.4 0.2 -1.4 0.2 -3.0 -3.4 C-4.8 -8.0 -3.6 -13.8 0 -17.6 Z" fill="url(#${t}-cola-top)" stroke="#215c2a" stroke-width="0.75" stroke-linejoin="round"/>
      </g>`;break;case"hermie":r=`<defs>
        ${tt(t)}
        <linearGradient id="${t}-nan" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#fff078"/><stop offset="100%" stop-color="#e3bd1e"/>
        </linearGradient>
      </defs>
      <path d="M58.4 70 V90 H61.6 V70 Z" fill="#235428"/>
      ${W(t,60,46,2)}
      <!-- Bright yellow curved banana stamens ("nanners") poking from nested bracts -->
      <path d="M54 34 C56 24 63 24 66 32 C62 29 58 29 56 36 Z" fill="url(#${t}-nan)" stroke="#8c710d" stroke-width="0.9" stroke-linejoin="round"/>
      <path d="M63 46 C67 39 75 40 75 49 C71 45 68 45 65 50 Z" fill="url(#${t}-nan)" stroke="#8c710d" stroke-width="0.9" stroke-linejoin="round"/>
      <path d="M49 49 C52 42 59 42 61 50 C57 47 54 47 52 52 Z" fill="url(#${t}-nan)" stroke="#8c710d" stroke-width="0.9" stroke-linejoin="round"/>
      <!-- Pendulous male pollen sacs at lower node -->
      <path d="M53 68 L48 71 M67 68 L72 71" stroke="#2c6330" stroke-width="1.2" stroke-linecap="round"/>
      <path d="M48 70 C44 72 43 77 46 80 C49 81 52 78 51 73 Z" fill="#e6cf49" stroke="#7d6c14" stroke-width="1.05"/>
      <path d="M72 70 C76 72 77 77 74 80 C71 81 68 78 69 73 Z" fill="#e6cf49" stroke="#7d6c14" stroke-width="1.05"/>`;break;case"foxtailing":r=`<defs>
        ${tt(t)}
        <linearGradient id="${t}-heat" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stop-color="#f5b932" stop-opacity="0.34"/>
          <stop offset="100%" stop-color="#f5b932" stop-opacity="0"/>
        </linearGradient>
      </defs>
      <polygon points="36,11 84,11 94,44 26,44" fill="url(#${t}-heat)"/>
      <rect x="34" y="6" width="52" height="5" rx="2.5" fill="#46545f" stroke="#27323b" stroke-width="0.9"/>
      <rect x="39" y="9.5" width="42" height="1.8" rx="0.9" fill="#f7c844"/>
      <path d="M58.4 74 V90 H61.6 V74 Z" fill="#235428"/>
      <!-- Main Nested Bract Cola base -->
      ${W(t,60,56,1.72,{pistils:!1})}
      <!-- Stacked spire-like foxtail calyx towers shooting upward toward hot LED -->
      <path d="M55.5 36 C51.5 28 51.5 21 54.5 15 C57.5 21 59.5 27 59.5 35 Z" fill="#7acc6e" stroke="#235c2a" stroke-width="1.0" stroke-linejoin="round"/>
      <path d="M61 35 C63 25 65 19 68 13 C70 20 70.5 28 67.5 37 Z" fill="#88d67a" stroke="#235c2a" stroke-width="1.0" stroke-linejoin="round"/>
      <path d="M49 48 C42 42 38 36 37 28 C44 33 48.5 38 52 46 Z" fill="#74c468" stroke="#235c2a" stroke-width="1.0" stroke-linejoin="round"/>
      <path d="M71 47 C78 41 82 35 83 27 C76 32 71.5 37 68 45 Z" fill="#74c468" stroke="#235c2a" stroke-width="1.0" stroke-linejoin="round"/>
      <g stroke="#d97720" stroke-width="1.0" stroke-linecap="round" fill="none">
        <path d="M54.5 15 Q52 12 49.5 12.5"/><path d="M68 13 Q70.5 10 73 10.8"/>
      </g>
      <g stroke="#f0b429" stroke-width="1.3" stroke-linecap="round" opacity="0.82">
        <line x1="44" y1="13.5" x2="41" y2="20"/><line x1="60" y1="13.5" x2="60" y2="19.5"/><line x1="76" y1="13.5" x2="79" y2="20"/>
      </g>`;break;case"hlvd":r=`<defs>
        <linearGradient id="${t}-badge" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stop-color="#f7fcf8"/><stop offset="100%" stop-color="#e3f0e6"/>
        </linearGradient>
      </defs>
      <!-- Stunted, wide-angled brittle dudding plant -->
      <path d="M42 88 V36" stroke="#62784b" stroke-width="2.5" stroke-linecap="round"/>
      <path d="M42 52 Q56 56 71 67 M42 62 Q30 65 19 73 M42 46 Q32 46 25 53" stroke="#62784b" stroke-width="2.0" stroke-linecap="round" fill="none"/>
      <!-- Snap/brittle fracture mark on right branch -->
      <path d="M56 55 L58 60 L54 61" stroke="#b84a2a" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
      <!-- Sparse stunted dud buds (mini muted Variant 1 colas) -->
      ${W(t,42,31,.46,{muted:!0})}
      ${W(t,72,66,.36,{muted:!0})}
      ${W(t,18,72,.34,{muted:!0})}
      ${W(t,24,52,.3,{muted:!0})}
      <!-- Diagnostic PCR Lab Card -->
      <rect x="64" y="14" width="44" height="32" rx="7" fill="url(#${t}-badge)" stroke="#256131" stroke-width="1.4"/>
      <path d="M72 23 Q76 19 80 23 T88 23 T96 23 T100 23" stroke="#2d8a4b" stroke-width="1.3" fill="none" stroke-linecap="round"/>
      <path d="M72 23 Q76 27 80 23 T88 23 T96 23 T100 23" stroke="#74b587" stroke-width="1.1" fill="none" stroke-linecap="round"/>
      <text x="86" y="39.5" text-anchor="middle" font-family="system-ui, sans-serif" font-size="10.5" font-weight="800" fill="#1b5226">PCR</text>`;break;case"gnats":r=`<defs>
        <linearGradient id="${t}-soil" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stop-color="#594434"/><stop offset="100%" stop-color="#36281e"/>
        </linearGradient>
        <linearGradient id="${t}-trap" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#ffe659"/><stop offset="100%" stop-color="#ebb820"/>
        </linearGradient>
      </defs>
      <rect x="16" y="59" width="88" height="30" rx="5" fill="url(#${t}-soil)" stroke="#261c14" stroke-width="1.25"/>
      <path d="M18 64 H102" stroke="#735946" stroke-width="1.1" opacity="0.55"/>
      <!-- Translucent white larvae with tiny black head capsules in top soil -->
      <path d="M29 73 Q34 70.5 39 73" stroke="#e8efe0" stroke-width="2.4" stroke-linecap="round" fill="none"/>
      <circle cx="39.4" cy="73.1" r="1.1" fill="#1e2226"/>
      <path d="M51 79 Q56 76.5 61 79" stroke="#e8efe0" stroke-width="2.3" stroke-linecap="round" fill="none"/>
      <circle cx="61.4" cy="79.1" r="1.05" fill="#1e2226"/>
      <!-- Yellow sticky trap staked in soil -->
      <line x1="87" y1="47" x2="87" y2="62" stroke="#78661d" stroke-width="1.8" stroke-linecap="round"/>
      <rect x="76" y="15" width="22" height="33" rx="3" fill="url(#${t}-trap)" stroke="#9e7f12" stroke-width="1.25"/>
      <g fill="#1c2024">
        <circle cx="83" cy="25" r="1.6"/><circle cx="91" cy="33" r="1.5"/><circle cx="84" cy="39" r="1.3"/>
      </g>
      <!-- Hovering fungus gnats with delicate translucent V-wings -->
      <g>
        <g transform="translate(36, 36)">
          <path d="M0 -1 C-3 -5 -7 -5 -6 -1.5 C-4 -0.5 -1.5 -0.5 0 -1 Z M0 -1 C3 -5 7 -5 6 -1.5 C4 -0.5 1.5 -0.5 0 -1 Z" fill="#dce6ed" stroke="#758594" stroke-width="0.6" opacity="0.85"/>
          <ellipse cx="0" cy="0" rx="2.6" ry="1.4" fill="#323a42" stroke="#6a7885" stroke-width="0.45"/>
          <path d="M-1.5 1 L-3 3.5 M0 1 L0 3.8 M1.5 1 L3 3.5" stroke="#53606b" stroke-width="0.65" stroke-linecap="round"/>
        </g>
        <g transform="translate(55, 25)">
          <path d="M0 -1 C-3 -5 -7 -5 -6 -1.5 C-4 -0.5 -1.5 -0.5 0 -1 Z M0 -1 C3 -5 7 -5 6 -1.5 C4 -0.5 1.5 -0.5 0 -1 Z" fill="#dce6ed" stroke="#758594" stroke-width="0.6" opacity="0.85"/>
          <ellipse cx="0" cy="0" rx="2.6" ry="1.4" fill="#323a42" stroke="#6a7885" stroke-width="0.45"/>
          <path d="M-1.5 1 L-3 3.5 M0 1 L0 3.8 M1.5 1 L3 3.5" stroke="#53606b" stroke-width="0.65" stroke-linecap="round"/>
        </g>
        <g transform="translate(46, 48)">
          <path d="M0 -1 C-2.5 -4.2 -6 -4.2 -5 -1.2 C-3.2 -0.4 -1.2 -0.4 0 -1 Z M0 -1 C2.5 -4.2 6 -4.2 5 -1.2 C3.2 -0.4 1.2 -0.4 0 -1 Z" fill="#dce6ed" stroke="#758594" stroke-width="0.55" opacity="0.85"/>
          <ellipse cx="0" cy="0" rx="2.2" ry="1.2" fill="#323a42" stroke="#6a7885" stroke-width="0.45"/>
        </g>
      </g>`;break;default:r=y({g:t,defs:`<linearGradient id="${t}-bg" x1="20%" y1="0%" x2="80%" y2="100%">
          <stop offset="0%" stop-color="#56a85f"/>
          <stop offset="55%" stop-color="#489451"/>
          <stop offset="100%" stop-color="#32753b"/>
        </linearGradient>`,fill:`url(#${t}-bg)`,stroke:"#215429",veinColor:"#286431",petioleColor:"#24592c"})}return`<svg class="symptom-svg" viewBox="0 0 120 96" width="120" height="96" aria-hidden="true"><rect x="2" y="2" width="116" height="92" rx="10" fill="var(--secondary-background-color, rgba(127,127,127,0.08))" stroke="var(--divider-color, rgba(127,127,127,0.28))" stroke-width="1.2"/>${r}</svg>`}var gt=lt` .diag-search-block{display: flex;flex-direction: column;gap: 8px;margin-bottom: 12px}.diag-search-wrap{position: relative;display: flex;align-items: center;min-width: 0}.diag-search-icon{position: absolute;left: 11px;color: var(--secondary-text-color);pointer-events: none;--mdc-icon-size: 18px}.diag-search-input{width: 100%;padding-left: 36px;padding-right: 12px}.diag-search-input.has-clear{padding-right: 36px}.diag-search-clear{position: absolute;right: 6px;appearance: none;display: inline-flex;align-items: center;justify-content: center;width: 28px;height: 28px;border: none;border-radius: 999px;background: transparent;color: var(--secondary-text-color);cursor: pointer;--mdc-icon-size: 16px}.diag-search-clear:hover{background: var(--kc-hover-bg);color: var(--primary-text-color)}.diag-search-results{display: grid;grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));gap: 6px;max-height: 210px;overflow-y: auto;padding: 6px;border-radius: var(--kc-radius-m);border: 1px solid var(--kc-divider);background: var(--kc-surface-subtle)}.diag-search-hit{appearance: none;display: flex;align-items: center;gap: 8px;padding: 6px 8px;border-radius: var(--kc-radius-s);border: 1px solid transparent;background: var(--kc-surface-card);color: var(--primary-text-color);font: inherit;text-align: left;cursor: pointer;min-width: 0}.diag-search-hit:hover, .diag-search-hit.is-active{border-color: var(--primary-color, #03a9f4);background: color-mix(in srgb, var(--primary-color, #03a9f4) 10%, var(--kc-surface-card))}.diag-search-hit-body{display: flex;flex-direction: column;gap: 2px;min-width: 0}.diag-search-hit-label{font-size: var(--kc-font-xs);font-weight: 600;color: var(--primary-text-color);line-height: 1.3}.diag-search-hit-meta{font-size: var(--kc-font-xs);color: var(--secondary-text-color);line-height: 1.25}.diag-search-empty{display: inline-flex;align-items: center;gap: 6px;padding: 8px 10px;border-radius: var(--kc-radius-s);border: 1px solid var(--kc-divider);background: var(--kc-surface-subtle);font-size: var(--kc-font-xs);color: var(--secondary-text-color);--mdc-icon-size: 16px}.diag-step-label{font-size: var(--kc-font-s);font-weight: 600;line-height: 1.3;color: var(--secondary-text-color);margin: 0 0 6px}.diag-zone-section{margin-bottom: 4px}.diag-zone-bar{display: flex;align-items: center;gap: 10px}.diag-zone-svg-wrap{width: 44px;height: 54px;padding: 3px;box-sizing: border-box;border-radius: var(--kc-radius-m);border: 1px solid var(--kc-divider);background: var(--kc-surface-subtle);display: flex;align-items: center;justify-content: center;flex-shrink: 0}.diag-zone-svg-wrap .zone-svg{display: block;width: 100%;height: 100%}.diag-zone-seg{flex: 1;min-width: 0;display: flex;flex-wrap: wrap;gap: 2px}.diag-zone-btn{flex: 1 1 auto;min-height: 36px;padding: 5px 8px;font-size: var(--kc-font-xs);white-space: nowrap;text-align: center}@container (max-width: 560px){.diag-zone-section{display: grid;grid-template-columns: auto 1fr;grid-template-areas: "svg label" "seg seg";align-items: center;gap: 6px 8px}.diag-zone-section .diag-step-label{grid-area: label;margin: 0}.diag-zone-bar{display: contents}.diag-zone-svg-wrap{grid-area: svg;width: 32px;height: 40px;padding: 2px;border-radius: var(--kc-radius-s)}.diag-zone-seg{grid-area: seg;width: 100%;box-sizing: border-box}.diag-zone-btn{white-space: normal;min-height: 32px;padding: 4px 7px;line-height: 1.2}}.diag-workspace{display: grid;grid-template-columns: minmax(248px, 34%) minmax(0, 1fr);gap: 14px;align-items: start;margin-top: 12px}.diag-sym-col{min-width: 0}.diag-sym-head{display: flex;align-items: baseline;justify-content: space-between;gap: 8px;margin-bottom: 6px}.diag-sym-head .diag-step-label{margin: 0}.diag-sym-counter{font-size: var(--kc-font-xs);font-weight: 600;font-variant-numeric: tabular-nums;color: var(--secondary-text-color);white-space: nowrap;flex-shrink: 0}.diag-sym-strip-wrap{position: relative}.diag-sym-scroll{display: none}.diag-sym-list{display: flex;flex-direction: column;gap: 4px;border-top: 1px solid var(--kc-divider);padding-top: 6px}.diag-sym-item{appearance: none;box-sizing: border-box;display: flex;align-items: center;gap: 10px;width: 100%;padding: 7px 9px;border-radius: var(--kc-radius-m);border: 1px solid transparent;background: transparent;color: var(--primary-text-color);font-family: inherit;text-align: left;cursor: pointer;transition: background-color 0.15s ease, border-color 0.15s ease}.diag-sym-item:hover:not(.active){background: var(--kc-hover-bg)}.diag-sym-item.active{border-color: color-mix(in srgb, var(--primary-color, #03a9f4) 44%, transparent);background: color-mix(in srgb, var(--primary-color, #03a9f4) 12%, transparent)}.diag-sym-thumb{width: 50px;height: 40px;flex-shrink: 0;display: block}.diag-sym-thumb .symptom-svg{width: 100%;height: 100%;display: block}.diag-sym-label{font-size: var(--kc-font-s);line-height: 1.35;font-weight: 500;color: var(--primary-text-color);min-width: 0;overflow-wrap: break-word}.diag-sym-item.active .diag-sym-label{font-weight: 600}@container (max-width: 679px){.diag-workspace{display: flex;flex-direction: column;align-items: stretch;gap: 10px;margin-top: 10px}.diag-sym-col, .diag-sym-strip-wrap{width: 100%;max-width: 100%;min-width: 0}.diag-sym-list{flex-direction: row;align-items: stretch;gap: 8px;overflow-x: auto;overflow-y: hidden;scrollbar-width: none;-webkit-overflow-scrolling: touch;scroll-snap-type: x proximity;scroll-padding-inline: 28px;border-top: none;padding: 2px 0 4px}.diag-sym-list::-webkit-scrollbar{display: none}.diag-sym-item{flex: 0 0 auto;width: clamp(210px, 74cqi, 252px);scroll-snap-align: center;padding: 7px 10px;border: 1px solid var(--kc-divider);background: var(--kc-surface-subtle)}.diag-sym-item.active{border-color: var(--primary-color, #03a9f4);background: color-mix(in srgb, var(--primary-color, #03a9f4) 13%, var(--kc-surface-card))}.diag-sym-scroll{appearance: none;position: absolute;top: 2px;bottom: 4px;z-index: 2;display: inline-flex;align-items: center;justify-content: center;width: 28px;padding: 0;border: none;color: var(--secondary-text-color);cursor: pointer;opacity: 0;pointer-events: none;--mdc-icon-size: 18px;transition: opacity 0.15s ease, color 0.15s ease}.diag-sym-scroll-left{left: 0;justify-content: flex-start;padding-left: 2px;border-radius: var(--kc-radius-m) 0 0 var(--kc-radius-m);background: linear-gradient(to right, var(--kc-surface-card) 64%, transparent)}.diag-sym-scroll-right{right: 0;justify-content: flex-end;padding-right: 2px;border-radius: 0 var(--kc-radius-m) var(--kc-radius-m) 0;background: linear-gradient(to left, var(--kc-surface-card) 64%, transparent)}.diag-sym-strip-wrap.can-scroll-left .diag-sym-scroll-left, .diag-sym-strip-wrap.can-scroll-right .diag-sym-scroll-right{opacity: 1;pointer-events: auto}.diag-sym-scroll:hover{color: var(--primary-text-color)}}.result-box{border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.28));border-radius: 12px;padding: 16px;background: var(--secondary-background-color, rgba(127, 127, 127, 0.05));margin-top: 10px}.result-header{display: flex;justify-content: space-between;align-items: flex-start;gap: 10px;flex-wrap: wrap;margin-bottom: 8px}.eyebrow{font-size: var(--kc-font-s, 0.8125rem);text-transform: uppercase;letter-spacing: 0.04em;color: var(--secondary-text-color)}.result-title{font-size: var(--kc-font-l, 1rem);font-weight: 600}.diag-detail{margin-top: 0;padding: 14px 16px;border: 1px solid var(--kc-divider);border-radius: var(--kc-radius-l);background: var(--kc-surface-subtle);min-width: 0}@container (max-width: 520px){.diag-detail{padding: 12px}}.diag-detail-header{margin-bottom: 10px;align-items: flex-start}.diag-detail-title-wrap{min-width: 0;flex: 1 1 200px}.diag-detail .eyebrow{font-size: var(--kc-font-xs);font-weight: 600;margin-bottom: 2px}.diag-detail .result-title{line-height: var(--kc-lh-tight)}.diag-tag-badge{align-self: flex-start;flex-shrink: 0}.diag-overview{display: flex;align-items: flex-start;gap: 14px;margin: 0 0 12px}.diag-why-col{flex: 1;min-width: 0}.diag-section{margin-top: 10px;padding-top: 10px;border-top: 1px solid var(--kc-divider)}.diag-section-head{display: flex;align-items: center;gap: 6px;font-size: var(--kc-font-s);font-weight: 600;line-height: 1.3;color: var(--primary-text-color);margin: 0 0 6px;--mdc-icon-size: 16px}.diag-section-head ha-icon{color: var(--primary-color, #03a9f4);flex-shrink: 0}.diag-body-text{margin: 0;font-size: var(--kc-font-m);line-height: var(--kc-lh-normal);color: var(--primary-text-color)}.diag-check-list{margin: 6px 0 0;padding-left: 18px;font-size: var(--kc-font-m);line-height: var(--kc-lh-normal);color: var(--primary-text-color)}.diag-check-list li{margin-bottom: 4px}.diag-check-list li:last-child{margin-bottom: 0}.diag-action-box{margin-top: 12px;padding: 10px 12px;border-radius: var(--kc-radius-m);border: 1px solid color-mix(in srgb, var(--primary-color, #03a9f4) 28%, var(--kc-divider));border-left: 3px solid var(--primary-color, #03a9f4);background: color-mix(in srgb, var(--primary-color, #03a9f4) 7%, var(--kc-surface-card))}.diag-confused{margin-top: 10px;padding-top: 10px;border-top: 1px solid var(--kc-divider)}.diag-muted-head, .diag-muted-head ha-icon{color: var(--secondary-text-color)}.diag-muted-text{color: var(--secondary-text-color);font-size: var(--kc-font-s)}.diag-result-footer{margin-top: 12px;padding-top: 10px;border-top: 1px solid var(--kc-divider);display: flex;flex-direction: column;gap: 10px}.diag-note-row{display: flex;align-items: flex-start;gap: 7px;font-size: var(--kc-font-xs);line-height: var(--kc-lh-normal);color: var(--secondary-text-color);--mdc-icon-size: 16px}.diag-note-row ha-icon{color: var(--success-color, #43a047);flex-shrink: 0;margin-top: 1px}.diag-footer-actions{display: flex;align-items: center;justify-content: space-between;flex-wrap: wrap;gap: 8px 12px}.diag-ask-ai-btn{max-width: 100%}.diag-chapter-link{display: inline-flex;align-items: center;gap: 5px;min-height: 32px;color: var(--primary-color, #03a9f4);font-size: var(--kc-font-s);font-weight: 600;text-decoration: none;--mdc-icon-size: 15px}.diag-chapter-link:hover{text-decoration: underline;text-underline-offset: 2px}.diag-chapter-link .diag-chapter-icon{flex-shrink: 0}.diag-chapter-link .diag-ext-icon{--mdc-icon-size: 12px;opacity: 0.65;flex-shrink: 0;transition: opacity 0.15s ease}.diag-chapter-link:hover .diag-ext-icon{opacity: 1}.diag-live-strip{margin: 6px 0 8px;padding: 8px 10px;border-radius: var(--kc-radius-m);border: 1px solid var(--kc-divider);background: color-mix(in srgb, var(--primary-text-color) 3%, var(--kc-surface-card))}.diag-live-head{display: flex;align-items: flex-start;gap: 5px;font-size: var(--kc-font-xs);font-weight: 600;line-height: 1.3;color: var(--secondary-text-color);margin-bottom: 7px;--mdc-icon-size: 15px}.diag-live-head ha-icon{color: var(--primary-color, #03a9f4);flex-shrink: 0;margin-top: 0.5px}.symptom-svg-card{width: 132px;flex-shrink: 0;text-align: center}.symptom-svg{display: block;margin: 0 auto;max-width: 100%;height: auto}.symptom-svg-caption{font-size: var(--kc-font-xs);line-height: 1.3;color: var(--secondary-text-color);margin-top: 5px}@container (max-width: 460px){.diag-overview{flex-direction: column;align-items: stretch;gap: 10px}.symptom-svg-card{width: 100%;display: flex;align-items: center;gap: 12px;text-align: left}.symptom-svg-card .symptom-svg{width: 96px;height: 77px;margin: 0;flex-shrink: 0}.symptom-svg-caption{margin-top: 0;flex: 1;min-width: 0}}`;function St({loc:e,zoneId:h,symptomId:s,search:i="",docsUrl:t,activeCtx:r,live:u,canAskAi:k,scrollLabels:m,callbacks:p}){let f=e.ui,j=e.decimal_sep||".",C=Array.isArray(e.triage_zones)?e.triage_zones:[],c=C.find(l=>l.id===h)||C[0];if(!c)return Z;let $=Array.isArray(c.symptoms)?c.symptoms:[],_=Math.max(0,$.findIndex(l=>l.id===s)),a=$[_];if(!a)return Z;let A=m?.left||"Scroll symptoms left",o=m?.right||"Scroll symptoms right",L=f.diag_search_placeholder||"Search all symptoms (e.g. brown spots, curling, mites, pH)\u2026",T=f.diag_search_clear||"Clear symptom search",v=f.diag_search_no_matches||"No matching symptoms found.",P=i.trim(),F=[];if(P)for(let l of C)for(let n of l.symptoms||[]){let x=[l.label,n.label,n.cause,n.tag,n.why,n.action,n.confused||"",...n.check||[]].join(" ");dt(x,P)&&F.push({zoneId:l.id,zoneLabel:l.label,symptom:n})}return b` <div class="section-block diag-tab"> ${p.onSearchInput?b` <div class="diag-search-block"><div class="diag-search-wrap"><ha-icon class="diag-search-icon" icon="mdi:magnify" aria-hidden="true"></ha-icon><input id="in-diag-search" class="kc-input diag-search-input ${i.length>0?"has-clear":""}" type="search" data-diag-search aria-label=${L} placeholder=${L} .value=${i} @input=${l=>{let n=l.target;n&&p.onSearchInput?.(n.value)}} /> ${i.length>0?b` <button type="button" class="diag-search-clear" data-diag-search-clear aria-label=${T} title=${T} @click=${()=>p.onClearSearch?.()} ><ha-icon icon="mdi:close" aria-hidden="true"></ha-icon></button> `:Z} </div> ${P?F.length>0?b` <div class="diag-search-results" role="list" data-diag-search-results> ${F.map(({zoneId:l,zoneLabel:n,symptom:x})=>b` <button type="button" role="listitem" class="diag-search-hit ${l===c.id&&x.id===a.id?"is-active":""}" data-diag-search-hit="${l}:${x.id}" @click=${()=>{p.onSelectSearchMatch?p.onSelectSearchMatch(l,x.id):(p.onSelectZone(l,x.id),p.onSelectSymptom(x.id))}} ><span class="diag-sym-thumb" aria-hidden="true"> ${V(N(x.id,"thumb"))} </span><span class="diag-search-hit-body"><span class="diag-search-hit-label">${x.label}</span><span class="diag-search-hit-meta">${x.cause} · ${n}</span></span></button> `)} </div> `:b` <div class="diag-search-empty" role="status" data-diag-search-empty><ha-icon icon="mdi:text-box-search-outline" aria-hidden="true"></ha-icon><span>${v}</span></div> `:Z} </div> `:Z} <div class="diag-zone-section"><div class="diag-step-label" id="diag-step1-label">${f.diag_step1}</div><div class="diag-zone-bar"><div class="diag-zone-svg-wrap" aria-hidden="true"> ${V(pt(c.id))} </div><div class="kc-segmented diag-zone-seg" role="group" aria-labelledby="diag-step1-label" > ${C.map(l=>{let n=l.id===c.id;return b` <button type="button" class="kc-seg-btn diag-zone-btn ${n?"is-active active":""}" aria-pressed=${n?"true":"false"} data-zone=${l.id} @click=${()=>p.onSelectZone(l.id,l.symptoms[0]?.id??"")} > ${l.label} </button> `})} </div></div></div><div class="diag-workspace"><div class="diag-sym-col"><div class="diag-sym-head"><div class="diag-step-label" id="diag-step2-label">${f.diag_step2}</div><span class="diag-sym-counter" aria-live="polite"> ${_+1} / ${$.length} </span></div><div class="diag-sym-strip-wrap"><button type="button" class="diag-sym-scroll diag-sym-scroll-left" tabindex="-1" aria-label=${A} @click=${()=>p.onScrollSymptoms?.(-1)} ><ha-icon icon="mdi:chevron-left" aria-hidden="true"></ha-icon></button><div class="diag-sym-list" role="group" aria-labelledby="diag-step2-label" @scroll=${()=>p.onSymptomScroll?.()} > ${$.map(l=>{let n=l.id===a.id;return b` <button type="button" class="diag-sym-item ${n?"active":""}" aria-pressed=${n?"true":"false"} data-symptom=${l.id} @click=${()=>p.onSelectSymptom(l.id)} ><span class="diag-sym-thumb" aria-hidden="true"> ${V(N(l.id,"thumb"))} </span><span class="diag-sym-label">${l.label}</span></button> `})} </div><button type="button" class="diag-sym-scroll diag-sym-scroll-right" tabindex="-1" aria-label=${o} @click=${()=>p.onScrollSymptoms?.(1)} ><ha-icon icon="mdi:chevron-right" aria-hidden="true"></ha-icon></button></div></div><div class="result-box diag-detail"><div class="result-header diag-detail-header"><div class="diag-detail-title-wrap"><div class="eyebrow">${f.diag_cause}</div><div class="result-title">${S(z(a.cause))}</div></div><span class="kc-badge diag-tag-badge">${a.tag}</span></div><div class="diag-overview"><div class="symptom-svg-card"> ${V(N(a.id))} <div class="symptom-svg-caption">${f.diag_svg_caption}</div></div><div class="diag-why-col"><div class="diag-section-head"><span>${f.diag_why}</span></div><p class="diag-body-text">${S(z(a.why))}</p></div></div><div class="diag-section"><div class="diag-section-head"><ha-icon icon="mdi:clipboard-check-outline" aria-hidden="true"></ha-icon><span>${f.diag_check}</span></div><div data-live-slot="diag-live"> ${st(r,u,a.id,f,j,p.onOpenEntity)} </div><ul class="diag-check-list"> ${a.check.map(l=>b`<li>${S(z(l))}</li>`)} </ul></div><div class="diag-action-box"><div class="diag-section-head diag-action-head"><ha-icon icon="mdi:check-circle-outline" aria-hidden="true"></ha-icon><span>${f.diag_action}</span></div><p class="diag-body-text">${S(z(a.action))}</p></div> ${a.confused?b` <div class="diag-confused"><div class="diag-section-head diag-muted-head"><ha-icon icon="mdi:compare-horizontal" aria-hidden="true"></ha-icon><span>${f.diag_confused}</span></div><p class="diag-body-text diag-muted-text">${S(z(a.confused))}</p></div> `:Z} <div class="diag-result-footer"><div class="diag-note-row"><ha-icon icon="mdi:sprout-outline" aria-hidden="true"></ha-icon><span>${S(z(f.diag_note))}</span></div><div class="diag-footer-actions"> ${k&&p.onAskAiAboutSymptom?b` <button type="button" class="kc-btn-tonal diag-ask-ai-btn" data-ask-ai-symptom=${a.id} @click=${()=>p.onAskAiAboutSymptom?.(a)} ><ha-icon icon="mdi:creation" aria-hidden="true"></ha-icon><span>${f.diag_ask_ai_btn||"Check with AI"}</span></button> `:Z} <a class="diag-chapter-link" href=${t(a.chapter)} target="_blank" rel="noopener noreferrer" ><ha-icon class="diag-chapter-icon" icon="mdi:book-open-page-variant-outline" aria-hidden="true" ></ha-icon><span>${f.read_chapter}</span><ha-icon class="diag-ext-icon" icon="mdi:open-in-new" aria-hidden="true" ></ha-icon></a></div></div></div></div></div> `}export{gt as TAB_STYLES,St as renderDiagnosticsTab};
