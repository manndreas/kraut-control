// KrautControl Frontend Bundle (TypeScript + Lit + esbuild). Edit frontend/src/ and run `npm run build`.
function J(s,i){typeof customElements<"u"&&!customElements.get(s)&&customElements.define(s,i)}function it(s){typeof window>"u"||(window.customCards=window.customCards||[],window.customCards.some(i=>i.type===s.type)||window.customCards.push(s))}function fe(s,i){let t=s?.language||i?.locale?.language||i?.language;return typeof t=="string"&&t.trim()?t.trim():void 0}var he=class extends HTMLElement{static async generate(i,t){let e={type:"kraut_control/dashboard_config"},r=fe(i,t);r&&(e.language=r);let a=await t.callWS(e);return i?.title?{...a,title:i.title}:a}},ge=class extends HTMLElement{static async generate(i,t){let e={type:"kraut_control/dashboard_config",view:i?.view||"growbox"};i?.growbox&&(e.growbox=i.growbox);let r=fe(i,t);return r&&(e.language=r),{...await t.callWS(e),...i?.title?{title:i.title}:{},...i?.icon?{icon:i.icon}:{},...i?.path?{path:i.path}:{}}}},me=class extends HTMLElement{static async generate(i,t){let e={type:"kraut_control/dashboard_config",section:i?.section||"cockpit"};i?.growbox&&(e.growbox=i.growbox),i?.room&&(e.room=i.room);let r=fe(i,t);r&&(e.language=r);let a=await t.callWS(e);return typeof i?.column_span=="number"&&Number.isInteger(i.column_span)&&i.column_span>0?{...a,column_span:i.column_span}:a}};J("ll-strategy-dashboard-kraut-control",he);J("ll-strategy-view-kraut-control",ge);J("ll-strategy-section-kraut-control",me);var te=globalThis,ee=te.ShadowRoot&&(te.ShadyCSS===void 0||te.ShadyCSS.nativeShadow)&&"adoptedStyleSheets"in Document.prototype&&"replace"in CSSStyleSheet.prototype,_e=Symbol(),tr=new WeakMap,Ht=class{constructor(i,t,e){if(this._$cssResult$=!0,e!==_e)throw Error("CSSResult is not constructable. Use `unsafeCSS` or `css` instead.");this.cssText=i,this.t=t}get styleSheet(){let i=this.o,t=this.t;if(ee&&i===void 0){let e=t!==void 0&&t.length===1;e&&(i=tr.get(t)),i===void 0&&((this.o=i=new CSSStyleSheet).replaceSync(this.cssText),e&&tr.set(t,i))}return i}toString(){return this.cssText}},er=s=>new Ht(typeof s=="string"?s:s+"",void 0,_e),Z=(s,...i)=>{let t=s.length===1?s[0]:i.reduce((e,r,a)=>e+(n=>{if(n._$cssResult$===!0)return n.cssText;if(typeof n=="number")return n;throw Error("Value passed to 'css' function must be a 'css' function result: "+n+". Use 'unsafeCSS' to pass non-literal values, but take care to ensure page security.")})(r)+s[a+1],s[0]);return new Ht(t,s,_e)},rr=(s,i)=>{if(ee)s.adoptedStyleSheets=i.map(t=>t instanceof CSSStyleSheet?t:t.styleSheet);else for(let t of i){let e=document.createElement("style"),r=te.litNonce;r!==void 0&&e.setAttribute("nonce",r),e.textContent=t.cssText,s.appendChild(e)}},be=ee?s=>s:s=>s instanceof CSSStyleSheet?(i=>{let t="";for(let e of i.cssRules)t+=e.cssText;return er(t)})(s):s;var{is:$i,defineProperty:wi,getOwnPropertyDescriptor:ki,getOwnPropertyNames:Si,getOwnPropertySymbols:Ci,getPrototypeOf:Mi}=Object,re=globalThis,ir=re.trustedTypes,Ti=ir?ir.emptyScript:"",Li=re.reactiveElementPolyfillSupport,Bt=(s,i)=>s,ve={toAttribute(s,i){switch(i){case Boolean:s=s?Ti:null;break;case Object:case Array:s=s==null?s:JSON.stringify(s)}return s},fromAttribute(s,i){let t=s;switch(i){case Boolean:t=s!==null;break;case Number:t=s===null?null:Number(s);break;case Object:case Array:try{t=JSON.parse(s)}catch{t=null}}return t}},sr=(s,i)=>!$i(s,i),ar={attribute:!0,type:String,converter:ve,reflect:!1,useDefault:!1,hasChanged:sr};Symbol.metadata??=Symbol("metadata"),re.litPropertyMetadata??=new WeakMap;var gt=class extends HTMLElement{static addInitializer(i){this._$Ei(),(this.l??=[]).push(i)}static get observedAttributes(){return this.finalize(),this._$Eh&&[...this._$Eh.keys()]}static createProperty(i,t=ar){if(t.state&&(t.attribute=!1),this._$Ei(),this.prototype.hasOwnProperty(i)&&((t=Object.create(t)).wrapped=!0),this.elementProperties.set(i,t),!t.noAccessor){let e=Symbol(),r=this.getPropertyDescriptor(i,e,t);r!==void 0&&wi(this.prototype,i,r)}}static getPropertyDescriptor(i,t,e){let{get:r,set:a}=ki(this.prototype,i)??{get(){return this[t]},set(n){this[t]=n}};return{get:r,set(n){let o=r?.call(this);a?.call(this,n),this.requestUpdate(i,o,e)},configurable:!0,enumerable:!0}}static getPropertyOptions(i){return this.elementProperties.get(i)??ar}static _$Ei(){if(this.hasOwnProperty(Bt("elementProperties")))return;let i=Mi(this);i.finalize(),i.l!==void 0&&(this.l=[...i.l]),this.elementProperties=new Map(i.elementProperties)}static finalize(){if(this.hasOwnProperty(Bt("finalized")))return;if(this.finalized=!0,this._$Ei(),this.hasOwnProperty(Bt("properties"))){let t=this.properties,e=[...Si(t),...Ci(t)];for(let r of e)this.createProperty(r,t[r])}let i=this[Symbol.metadata];if(i!==null){let t=litPropertyMetadata.get(i);if(t!==void 0)for(let[e,r]of t)this.elementProperties.set(e,r)}this._$Eh=new Map;for(let[t,e]of this.elementProperties){let r=this._$Eu(t,e);r!==void 0&&this._$Eh.set(r,t)}this.elementStyles=this.finalizeStyles(this.styles)}static finalizeStyles(i){let t=[];if(Array.isArray(i)){let e=new Set(i.flat(1/0).reverse());for(let r of e)t.unshift(be(r))}else i!==void 0&&t.push(be(i));return t}static _$Eu(i,t){let e=t.attribute;return e===!1?void 0:typeof e=="string"?e:typeof i=="string"?i.toLowerCase():void 0}constructor(){super(),this._$Ep=void 0,this.isUpdatePending=!1,this.hasUpdated=!1,this._$Em=null,this._$Ev()}_$Ev(){this._$ES=new Promise(i=>this.enableUpdating=i),this._$AL=new Map,this._$E_(),this.requestUpdate(),this.constructor.l?.forEach(i=>i(this))}addController(i){(this._$EO??=new Set).add(i),this.renderRoot!==void 0&&this.isConnected&&i.hostConnected?.()}removeController(i){this._$EO?.delete(i)}_$E_(){let i=new Map,t=this.constructor.elementProperties;for(let e of t.keys())this.hasOwnProperty(e)&&(i.set(e,this[e]),delete this[e]);i.size>0&&(this._$Ep=i)}createRenderRoot(){let i=this.shadowRoot??this.attachShadow(this.constructor.shadowRootOptions);return rr(i,this.constructor.elementStyles),i}connectedCallback(){this.renderRoot??=this.createRenderRoot(),this.enableUpdating(!0),this._$EO?.forEach(i=>i.hostConnected?.())}enableUpdating(i){}disconnectedCallback(){this._$EO?.forEach(i=>i.hostDisconnected?.())}attributeChangedCallback(i,t,e){this._$AK(i,e)}_$ET(i,t){let e=this.constructor.elementProperties.get(i),r=this.constructor._$Eu(i,e);if(r!==void 0&&e.reflect===!0){let a=(e.converter?.toAttribute!==void 0?e.converter:ve).toAttribute(t,e.type);this._$Em=i,a==null?this.removeAttribute(r):this.setAttribute(r,a),this._$Em=null}}_$AK(i,t){let e=this.constructor,r=e._$Eh.get(i);if(r!==void 0&&this._$Em!==r){let a=e.getPropertyOptions(r),n=typeof a.converter=="function"?{fromAttribute:a.converter}:a.converter?.fromAttribute!==void 0?a.converter:ve;this._$Em=r;let o=n.fromAttribute(t,a.type);this[r]=o??this._$Ej?.get(r)??o,this._$Em=null}}requestUpdate(i,t,e,r=!1,a){if(i!==void 0){let n=this.constructor;if(r===!1&&(a=this[i]),e??=n.getPropertyOptions(i),!((e.hasChanged??sr)(a,t)||e.useDefault&&e.reflect&&a===this._$Ej?.get(i)&&!this.hasAttribute(n._$Eu(i,e))))return;this.C(i,t,e)}this.isUpdatePending===!1&&(this._$ES=this._$EP())}C(i,t,{useDefault:e,reflect:r,wrapped:a},n){e&&!(this._$Ej??=new Map).has(i)&&(this._$Ej.set(i,n??t??this[i]),a!==!0||n!==void 0)||(this._$AL.has(i)||(this.hasUpdated||e||(t=void 0),this._$AL.set(i,t)),r===!0&&this._$Em!==i&&(this._$Eq??=new Set).add(i))}async _$EP(){this.isUpdatePending=!0;try{await this._$ES}catch(t){Promise.reject(t)}let i=this.scheduleUpdate();return i!=null&&await i,!this.isUpdatePending}scheduleUpdate(){return this.performUpdate()}performUpdate(){if(!this.isUpdatePending)return;if(!this.hasUpdated){if(this.renderRoot??=this.createRenderRoot(),this._$Ep){for(let[r,a]of this._$Ep)this[r]=a;this._$Ep=void 0}let e=this.constructor.elementProperties;if(e.size>0)for(let[r,a]of e){let{wrapped:n}=a,o=this[r];n!==!0||this._$AL.has(r)||o===void 0||this.C(r,void 0,a,o)}}let i=!1,t=this._$AL;try{i=this.shouldUpdate(t),i?(this.willUpdate(t),this._$EO?.forEach(e=>e.hostUpdate?.()),this.update(t)):this._$EM()}catch(e){throw i=!1,this._$EM(),e}i&&this._$AE(t)}willUpdate(i){}_$AE(i){this._$EO?.forEach(t=>t.hostUpdated?.()),this.hasUpdated||(this.hasUpdated=!0,this.firstUpdated(i)),this.updated(i)}_$EM(){this._$AL=new Map,this.isUpdatePending=!1}get updateComplete(){return this.getUpdateComplete()}getUpdateComplete(){return this._$ES}shouldUpdate(i){return!0}update(i){this._$Eq&&=this._$Eq.forEach(t=>this._$ET(t,this[t])),this._$EM()}updated(i){}firstUpdated(i){}};gt.elementStyles=[],gt.shadowRootOptions={mode:"open"},gt[Bt("elementProperties")]=new Map,gt[Bt("finalized")]=new Map,Li?.({ReactiveElement:gt}),(re.reactiveElementVersions??=[]).push("2.1.2");var Ce=globalThis,nr=s=>s,ie=Ce.trustedTypes,or=ie?ie.createPolicy("lit-html",{createHTML:s=>s}):void 0,hr="$lit$",vt=`lit$${Math.random().toFixed(9).slice(2)}$`,gr="?"+vt,Ai=`<${gr}>`,Ct=document,Gt=()=>Ct.createComment(""),Wt=s=>s===null||typeof s!="object"&&typeof s!="function",Me=Array.isArray,Ri=s=>Me(s)||typeof s?.[Symbol.iterator]=="function",ye=`[ 	
\f\r]`,Ut=/<(?:(!--|\/[^a-zA-Z])|(\/?[a-zA-Z][^>\s]*)|(\/?$))/g,lr=/-->/g,cr=/>/g,kt=RegExp(`>|${ye}(?:([^\\s"'>=/]+)(${ye}*=${ye}*(?:[^ 	
\f\r"'\`<>=]|("|')|))|$)`,"g"),dr=/'/g,pr=/"/g,mr=/^(?:script|style|textarea|title)$/i,Te=s=>(i,...t)=>({_$litType$:s,strings:i,values:t}),p=Te(1),X=Te(2),hs=Te(3),mt=Symbol.for("lit-noChange"),m=Symbol.for("lit-nothing"),ur=new WeakMap,St=Ct.createTreeWalker(Ct,129);function fr(s,i){if(!Me(s)||!s.hasOwnProperty("raw"))throw Error("invalid template strings array");return or!==void 0?or.createHTML(i):i}var Ei=(s,i)=>{let t=s.length-1,e=[],r,a=i===2?"<svg>":i===3?"<math>":"",n=Ut;for(let o=0;o<t;o++){let l=s[o],c,u,d=-1,h=0;for(;h<l.length&&(n.lastIndex=h,u=n.exec(l),u!==null);)h=n.lastIndex,n===Ut?u[1]==="!--"?n=lr:u[1]!==void 0?n=cr:u[2]!==void 0?(mr.test(u[2])&&(r=RegExp("</"+u[2],"g")),n=kt):u[3]!==void 0&&(n=kt):n===kt?u[0]===">"?(n=r??Ut,d=-1):u[1]===void 0?d=-2:(d=n.lastIndex-u[2].length,c=u[1],n=u[3]===void 0?kt:u[3]==='"'?pr:dr):n===pr||n===dr?n=kt:n===lr||n===cr?n=Ut:(n=kt,r=void 0);let g=n===kt&&s[o+1].startsWith("/>")?" ":"";a+=n===Ut?l+Ai:d>=0?(e.push(c),l.slice(0,d)+hr+l.slice(d)+vt+g):l+vt+(d===-2?o:g)}return[fr(s,a+(s[t]||"<?>")+(i===2?"</svg>":i===3?"</math>":"")),e]},qt=class s{constructor({strings:i,_$litType$:t},e){let r;this.parts=[];let a=0,n=0,o=i.length-1,l=this.parts,[c,u]=Ei(i,t);if(this.el=s.createElement(c,e),St.currentNode=this.el.content,t===2||t===3){let d=this.el.content.firstChild;d.replaceWith(...d.childNodes)}for(;(r=St.nextNode())!==null&&l.length<o;){if(r.nodeType===1){if(r.hasAttributes())for(let d of r.getAttributeNames())if(d.endsWith(hr)){let h=u[n++],g=r.getAttribute(d).split(vt),b=/([.?@])?(.*)/.exec(h);l.push({type:1,index:a,name:b[2],strings:g,ctor:b[1]==="."?$e:b[1]==="?"?we:b[1]==="@"?ke:Pt}),r.removeAttribute(d)}else d.startsWith(vt)&&(l.push({type:6,index:a}),r.removeAttribute(d));if(mr.test(r.tagName)){let d=r.textContent.split(vt),h=d.length-1;if(h>0){r.textContent=ie?ie.emptyScript:"";for(let g=0;g<h;g++)r.append(d[g],Gt()),St.nextNode(),l.push({type:2,index:++a});r.append(d[h],Gt())}}}else if(r.nodeType===8)if(r.data===gr)l.push({type:2,index:a});else{let d=-1;for(;(d=r.data.indexOf(vt,d+1))!==-1;)l.push({type:7,index:a}),d+=vt.length-1}a++}}static createElement(i,t){let e=Ct.createElement("template");return e.innerHTML=i,e}};function jt(s,i,t=s,e){if(i===mt)return i;let r=e!==void 0?t._$Co?.[e]:t._$Cl,a=Wt(i)?void 0:i._$litDirective$;return r?.constructor!==a&&(r?._$AO?.(!1),a===void 0?r=void 0:(r=new a(s),r._$AT(s,t,e)),e!==void 0?(t._$Co??=[])[e]=r:t._$Cl=r),r!==void 0&&(i=jt(s,r._$AS(s,i.values),r,e)),i}var xe=class{constructor(i,t){this._$AV=[],this._$AN=void 0,this._$AD=i,this._$AM=t}get parentNode(){return this._$AM.parentNode}get _$AU(){return this._$AM._$AU}u(i){let{el:{content:t},parts:e}=this._$AD,r=(i?.creationScope??Ct).importNode(t,!0);St.currentNode=r;let a=St.nextNode(),n=0,o=0,l=e[0];for(;l!==void 0;){if(n===l.index){let c;l.type===2?c=new Vt(a,a.nextSibling,this,i):l.type===1?c=new l.ctor(a,l.name,l.strings,this,i):l.type===6&&(c=new Se(a,this,i)),this._$AV.push(c),l=e[++o]}n!==l?.index&&(a=St.nextNode(),n++)}return St.currentNode=Ct,r}p(i){let t=0;for(let e of this._$AV)e!==void 0&&(e.strings!==void 0?(e._$AI(i,e,t),t+=e.strings.length-2):e._$AI(i[t])),t++}},Vt=class s{get _$AU(){return this._$AM?._$AU??this._$Cv}constructor(i,t,e,r){this.type=2,this._$AH=m,this._$AN=void 0,this._$AA=i,this._$AB=t,this._$AM=e,this.options=r,this._$Cv=r?.isConnected??!0}get parentNode(){let i=this._$AA.parentNode,t=this._$AM;return t!==void 0&&i?.nodeType===11&&(i=t.parentNode),i}get startNode(){return this._$AA}get endNode(){return this._$AB}_$AI(i,t=this){i=jt(this,i,t),Wt(i)?i===m||i==null||i===""?(this._$AH!==m&&this._$AR(),this._$AH=m):i!==this._$AH&&i!==mt&&this._(i):i._$litType$!==void 0?this.$(i):i.nodeType!==void 0?this.T(i):Ri(i)?this.k(i):this._(i)}O(i){return this._$AA.parentNode.insertBefore(i,this._$AB)}T(i){this._$AH!==i&&(this._$AR(),this._$AH=this.O(i))}_(i){this._$AH!==m&&Wt(this._$AH)?this._$AA.nextSibling.data=i:this.T(Ct.createTextNode(i)),this._$AH=i}$(i){let{values:t,_$litType$:e}=i,r=typeof e=="number"?this._$AC(i):(e.el===void 0&&(e.el=qt.createElement(fr(e.h,e.h[0]),this.options)),e);if(this._$AH?._$AD===r)this._$AH.p(t);else{let a=new xe(r,this),n=a.u(this.options);a.p(t),this.T(n),this._$AH=a}}_$AC(i){let t=ur.get(i.strings);return t===void 0&&ur.set(i.strings,t=new qt(i)),t}k(i){Me(this._$AH)||(this._$AH=[],this._$AR());let t=this._$AH,e,r=0;for(let a of i)r===t.length?t.push(e=new s(this.O(Gt()),this.O(Gt()),this,this.options)):e=t[r],e._$AI(a),r++;r<t.length&&(this._$AR(e&&e._$AB.nextSibling,r),t.length=r)}_$AR(i=this._$AA.nextSibling,t){for(this._$AP?.(!1,!0,t);i!==this._$AB;){let e=nr(i).nextSibling;nr(i).remove(),i=e}}setConnected(i){this._$AM===void 0&&(this._$Cv=i,this._$AP?.(i))}},Pt=class{get tagName(){return this.element.tagName}get _$AU(){return this._$AM._$AU}constructor(i,t,e,r,a){this.type=1,this._$AH=m,this._$AN=void 0,this.element=i,this.name=t,this._$AM=r,this.options=a,e.length>2||e[0]!==""||e[1]!==""?(this._$AH=Array(e.length-1).fill(new String),this.strings=e):this._$AH=m}_$AI(i,t=this,e,r){let a=this.strings,n=!1;if(a===void 0)i=jt(this,i,t,0),n=!Wt(i)||i!==this._$AH&&i!==mt,n&&(this._$AH=i);else{let o=i,l,c;for(i=a[0],l=0;l<a.length-1;l++)c=jt(this,o[e+l],t,l),c===mt&&(c=this._$AH[l]),n||=!Wt(c)||c!==this._$AH[l],c===m?i=m:i!==m&&(i+=(c??"")+a[l+1]),this._$AH[l]=c}n&&!r&&this.j(i)}j(i){i===m?this.element.removeAttribute(this.name):this.element.setAttribute(this.name,i??"")}},$e=class extends Pt{constructor(){super(...arguments),this.type=3}j(i){this.element[this.name]=i===m?void 0:i}},we=class extends Pt{constructor(){super(...arguments),this.type=4}j(i){this.element.toggleAttribute(this.name,!!i&&i!==m)}},ke=class extends Pt{constructor(i,t,e,r,a){super(i,t,e,r,a),this.type=5}_$AI(i,t=this){if((i=jt(this,i,t,0)??m)===mt)return;let e=this._$AH,r=i===m&&e!==m||i.capture!==e.capture||i.once!==e.once||i.passive!==e.passive,a=i!==m&&(e===m||r);r&&this.element.removeEventListener(this.name,this,e),a&&this.element.addEventListener(this.name,this,i),this._$AH=i}handleEvent(i){typeof this._$AH=="function"?this._$AH.call(this.options?.host??this.element,i):this._$AH.handleEvent(i)}},Se=class{constructor(i,t,e){this.element=i,this.type=6,this._$AN=void 0,this._$AM=t,this.options=e}get _$AU(){return this._$AM._$AU}_$AI(i){jt(this,i)}};var ji=Ce.litHtmlPolyfillSupport;ji?.(qt,Vt),(Ce.litHtmlVersions??=[]).push("3.3.3");var _r=(s,i,t)=>{let e=t?.renderBefore??i,r=e._$litPart$;if(r===void 0){let a=t?.renderBefore??null;e._$litPart$=r=new Vt(i.insertBefore(Gt(),a),a,void 0,t??{})}return r._$AI(s),r};var Le=globalThis,Y=class extends gt{constructor(){super(...arguments),this.renderOptions={host:this},this._$Do=void 0}createRenderRoot(){let i=super.createRenderRoot();return this.renderOptions.renderBefore??=i.firstChild,i}update(i){let t=this.render();this.hasUpdated||(this.renderOptions.isConnected=this.isConnected),super.update(i),this._$Do=_r(t,this.renderRoot,this.renderOptions)}connectedCallback(){super.connectedCallback(),this._$Do?.setConnected(!0)}disconnectedCallback(){super.disconnectedCallback(),this._$Do?.setConnected(!1)}render(){return mt}};Y._$litElement$=!0,Y.finalized=!0,Le.litElementHydrateSupport?.({LitElement:Y});var Pi=Le.litElementPolyfillSupport;Pi?.({LitElement:Y});(Le.litElementVersions??=[]).push("4.2.2");function W(s,i="Unknown error"){if(s instanceof Error)return s.message.trim()||s.name||i;if(typeof s=="string")return s.trim()||i;if(s&&typeof s=="object"){let t=s;if(typeof t.message=="string"&&t.message.trim())return t.message.trim();let e=t.error;if(e&&typeof e=="object"){let r=e.message;if(typeof r=="string"&&r.trim())return r.trim()}if(typeof e=="string"&&e.trim())return e.trim();if(typeof t.code=="string"&&t.code.trim())return t.code.trim();try{let r=JSON.stringify(s);if(r&&r!=="{}")return r}catch{}}return i}var at=Z`
  :host {
    display: block;

    /* HA-native typography scale with readable >= 12px floor (W-46 / W-34) */
    --kc-font-xs: max(12px, var(--ha-font-size-s, 0.78rem));
    --kc-font-s: max(12.5px, var(--ha-font-size-s, 0.8125rem));
    --kc-font-m: var(--ha-font-size-m, 0.875rem);
    --kc-font-l: var(--ha-font-size-l, 1rem);
    --kc-font-xl: var(--ha-font-size-xl, 1.25rem);
    --kc-card-title-size: var(--ha-font-size-l, 1rem);
    --kc-hero-title-size: min(
      1.35rem,
      var(--ha-card-header-font-size, var(--ha-font-size-xl, 1.25rem))
    );

    --kc-lh-tight: var(--ha-line-height-condensed, 1.28);
    --kc-lh-normal: var(--ha-line-height-normal, 1.45);

    /* Radii, spacing & surfaces */
    --kc-radius-s: 6px;
    --kc-radius-m: 10px;
    --kc-radius-l: 12px;
    --kc-radius-pill: 999px;

    --kc-divider: var(--divider-color, rgba(127, 127, 127, 0.24));
    --kc-border-strong: var(--divider-color, rgba(127, 127, 127, 0.36));
    --kc-surface-card: var(--ha-card-background, var(--card-background-color, #fff));
    --kc-surface-subtle: var(--secondary-background-color, rgba(127, 127, 127, 0.08));
    --kc-hover-bg: color-mix(in srgb, var(--primary-color, #03a9f4) 7%, transparent);
    --kc-focus-ring: 2px solid var(--primary-color, #03a9f4);
  }

  :focus-visible {
    outline: var(--kc-focus-ring);
    outline-offset: 2px;
  }
`,Dt=Z`
  .kc-select {
    appearance: none;
    -webkit-appearance: none;
    box-sizing: border-box;
    min-height: 40px;
    height: 40px;
    padding: 0 36px 0 12px;
    border-radius: var(--kc-radius-m, 10px);
    border: 1px solid var(--kc-border-strong, rgba(127, 127, 127, 0.36));
    background-color: var(--kc-surface-subtle, rgba(127, 127, 127, 0.08));
    background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16' viewBox='0 0 24 24' fill='none' stroke='%2378828e' stroke-width='2.25' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpolyline points='6 9 12 15 18 9'/%3E%3C/svg%3E");
    background-repeat: no-repeat;
    background-position: right 11px center;
    background-size: 16px 16px;
    color: var(--primary-text-color);
    font-family: inherit;
    font-size: var(--kc-font-m, 0.875rem);
    font-weight: 500;
    line-height: 1.25;
    cursor: pointer;
    transition: border-color 0.15s ease, background-color 0.15s ease;
  }

  .kc-select:hover:not(:disabled) {
    border-color: var(--primary-color, #03a9f4);
  }

  .kc-select:focus-visible {
    outline: var(--kc-focus-ring, 2px solid var(--primary-color, #03a9f4));
    outline-offset: 2px;
    border-color: var(--primary-color, #03a9f4);
  }

  .kc-select:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }
`,yt=Z`
  .kc-divider-list {
    display: flex;
    flex-direction: column;
    margin: 0;
    padding: 0;
  }

  .kc-divider-item {
    padding: 10px 6px;
    border-top: 1px solid var(--kc-divider, rgba(127, 127, 127, 0.24));
    background: transparent;
    transition: background-color 0.15s ease;
  }

  .kc-divider-item:first-child {
    border-top: none;
    padding-top: 4px;
  }

  .kc-divider-item:hover {
    background: var(--kc-hover-bg, color-mix(in srgb, var(--primary-color, #03a9f4) 7%, transparent));
    border-radius: var(--kc-radius-s, 6px);
  }

  .kc-divider-item.is-warn {
    background: color-mix(in srgb, var(--warning-color, #ff9800) 9%, transparent);
    border-radius: var(--kc-radius-s, 6px);
  }

  .kc-divider-item.is-error {
    background: color-mix(in srgb, var(--error-color, #e53935) 9%, transparent);
    border-radius: var(--kc-radius-s, 6px);
  }

  .kc-divider-item.is-active {
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 8%, transparent);
    border-radius: var(--kc-radius-s, 6px);
  }
`,dt=Z`
  .kc-alert {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 8px;
    margin-top: 8px;
    padding: 8px 10px;
    border-radius: var(--kc-radius-s, 6px);
    font-size: var(--kc-font-s, 0.8125rem);
    line-height: var(--kc-lh-normal, 1.45);
    border: 1px solid var(--kc-divider, rgba(127, 127, 127, 0.24));
    background: var(--kc-surface-subtle, rgba(127, 127, 127, 0.08));
    color: var(--primary-text-color);
  }

  .kc-alert.is-error {
    border-color: color-mix(in srgb, var(--error-color, #e53935) 45%, transparent);
    background: color-mix(in srgb, var(--error-color, #e53935) 10%, transparent);
    color: var(--error-color, #d9534f);
  }

  .kc-alert.is-warn {
    border-color: color-mix(in srgb, var(--warning-color, #ff9800) 48%, transparent);
    background: color-mix(in srgb, var(--warning-color, #ff9800) 11%, transparent);
    color: var(--primary-text-color);
  }

  .kc-alert-dismiss {
    appearance: none;
    background: transparent;
    border: none;
    color: inherit;
    font-size: 0.9rem;
    line-height: 1;
    padding: 2px 4px;
    cursor: pointer;
    border-radius: 4px;
    opacity: 0.78;
    flex-shrink: 0;
  }

  .kc-alert-dismiss:hover {
    opacity: 1;
    background: rgba(127, 127, 127, 0.16);
  }
`;var br="kc-fallback-toast",It=null;function Di(){return typeof document>"u"?!1:!!document.querySelector("home-assistant")}function Ii(){It!==null&&(clearTimeout(It),It=null),typeof document<"u"&&document.getElementById(br)?.remove()}function Fi(s,i,t){if(typeof document>"u"||!document.body)return;Ii();let e=document.createElement("div");e.id=br,e.className=`kc-fallback-toast is-${i}`,e.setAttribute("role","status"),e.setAttribute("aria-live","polite"),e.textContent=s;let r=i==="success"?"var(--success-color, #2e7d32)":i==="warning"?"var(--warning-color, #ed6c02)":i==="error"?"var(--error-color, #d32f2f)":"var(--primary-color, #03a9f4)";e.style.cssText=["position: fixed","bottom: 20px","left: 50%","transform: translateX(-50%)","z-index: 9999","max-width: min(92vw, 460px)","padding: 10px 16px","border-radius: 10px","background: var(--card-background-color, #1f242c)","color: var(--primary-text-color, #f5f5f5)",`border-left: 4px solid ${r}`,"box-shadow: 0 6px 20px rgba(0, 0, 0, 0.28)","font-size: 0.875rem","line-height: 1.4","pointer-events: auto"].join("; "),document.body.appendChild(e),t>0&&typeof setTimeout=="function"&&(It=setTimeout(()=>{It=null,e.remove()},t),It.unref?.())}function rt(s,i={}){let t=String(s??"").trim();if(!t)return;let e=typeof i.durationMs=="number"&&i.durationMs>=0?i.durationMs:4e3,r=i.kind??"info",a=()=>typeof CustomEvent>"u"?null:new CustomEvent("hass-notification",{bubbles:!0,composed:!0,detail:{message:t,duration:e}}),n=!1,o=i.host;if(o&&typeof o.dispatchEvent=="function"){let l=a();l&&(o.dispatchEvent(l),typeof Node<"u"&&o instanceof Node&&o.isConnected&&(n=!0))}if(!n&&typeof window<"u"&&typeof window.dispatchEvent=="function"){let l=a();l&&window.dispatchEvent(l)}!i.disableFallback&&!Di()&&Fi(t,r,e)}var vr={en:{title:"Download Grow Report",scope_label:"Run scope",scope_current:"Current run (interim)",scope_latest:"Latest finished run",scope_all:"All runs (archive + current)",btn_markdown:"Markdown",btn_json:"JSON",busy:"Preparing report\u2026",done:"Downloaded {filename}",error:"Download failed:"},de:{title:"Grow-Bericht herunterladen",scope_label:"Zeitraum",scope_current:"Aktueller Durchgang (Zwischenbericht)",scope_latest:"Letzter abgeschlossener Durchgang",scope_all:"Alle Durchg\xE4nge (Archiv + aktuell)",btn_markdown:"Markdown",btn_json:"JSON",busy:"Bericht wird erstellt\u2026",done:"Heruntergeladen: {filename}",error:"Download fehlgeschlagen:"}},xr={markdown:{ext:"md",mimeType:"text/markdown;charset=utf-8"},json:{ext:"json",mimeType:"application/json;charset=utf-8"}};function yr(s){let i=String(s||"en").trim().toLowerCase().replace("_","-").split("-")[0];return vr[i]||vr.en}function ae(s){return String(s||"growbox").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g,"").replace(/[^a-z0-9]+/g,"-").replace(/^-+|-+$/g,"")||"growbox"}function Ni(s,i="current",t="markdown",e=new Date){let a=xr[t==="json"?"json":"markdown"],n=e.toISOString().slice(0,10),o=ae(s),l=ae(i);return`kraut-control-${o}-${l}-${n}.${a.ext}`}function zi(s,i="markdown"){let t=s,e=t?.response??t??{},r=i==="json"?"json":"markdown",a=xr[r],n="";return r==="markdown"?n=String(e.content??e.markdown??""):n=`${JSON.stringify(e,null,2)}
`,{content:n,mimeType:a.mimeType,ext:a.ext}}function Oi({content:s,mimeType:i,filename:t}){if(typeof Blob>"u"||typeof URL>"u"||typeof URL.createObjectURL!="function"||typeof document>"u")throw new Error("Browser download API unavailable");let e=new Blob([s],{type:i}),r=URL.createObjectURL(e);try{let a=document.createElement("a");a.href=r,a.download=t,a.rel="noopener",a.style.display="none",document.body?.appendChild?.(a),a.click(),a.remove?.()}finally{typeof setTimeout=="function"?setTimeout(()=>URL.revokeObjectURL?.(r),1e3)?.unref?.():URL.revokeObjectURL?.(r)}}function Ki(s){if(!s)return null;let i=/filename\*=UTF-8''([^;\r\n]+)/i.exec(s);if(i&&i[1])try{return decodeURIComponent(i[1].trim())}catch{return i[1].trim()}let t=/filename="([^"]+)"/i.exec(s);if(t&&t[1])return t[1].trim();let e=/filename=([^;\r\n]+)/i.exec(s);return e&&e[1]?e[1].trim():null}async function $r(s,{url:i,growboxName:t="Growbox",runSelection:e="current",now:r=new Date}){if(!s||typeof s.fetchWithAuth!="function")throw new Error("Authenticated HTTP fetch unavailable");if(!i)throw new Error("Missing ZIP export URL");if(typeof URL>"u"||typeof URL.createObjectURL!="function"||typeof document>"u")throw new Error("Browser download API unavailable");let a=await s.fetchWithAuth(i);if(!a.ok){let h=`HTTP ${a.status}`;try{let g=(await a.text()).trim();g&&g.length<=240&&(h=g)}catch{}throw new Error(h)}let n=await a.blob(),o=r.toISOString().slice(0,10),l=`kraut-control-${ae(t)}-${ae(e)}-${o}.zip`,c=typeof a.headers?.get=="function"?a.headers.get("content-disposition"):null,u=Ki(c)||l,d=URL.createObjectURL(n);try{let h=document.createElement("a");h.href=d,h.download=u,h.rel="noopener",h.style.display="none",document.body?.appendChild?.(h),h.click(),h.remove?.()}finally{typeof setTimeout=="function"?setTimeout(()=>URL.revokeObjectURL?.(d),1e3)?.unref?.():URL.revokeObjectURL?.(d)}return{filename:u,bytes:n.size}}async function Re(s,{entityId:i,growboxName:t="Growbox",runSelection:e="current",format:r="markdown"}){if(!s||typeof s.callWS!="function")throw new Error("Home Assistant WebSocket connection unavailable");if(!i)throw new Error("Missing growbox status entity");let a=r==="json"?"json":"markdown",n=String(e||"current").trim(),o=n==="latest"||n==="all"||/^run-\d+$/i.test(n)?n:"current",l=await s.callWS({type:"call_service",domain:"kraut_control",service:"export_run_data",target:{entity_id:i},service_data:{run_selection:o,format:a,include_statistics:!0,include_timelapse:!1,save_to_file:!1},return_response:!0}),c=zi(l,a),u=Ni(t,o,a);return Oi({content:c.content,mimeType:c.mimeType,filename:u}),{filename:u,bytes:c.content.length}}var Ae=class extends Y{constructor(){super();this._hass=null;this._hydrating=!1;this._hydrateSeq=0;this._hydrateAttemptedKey="";this._hydrateRetryAfterMs=0;this._config={},this._scope="current",this._busy=!1,this._statusText="",this._statusKind="",this._resolvedEntity=null,this._resolvedName=null,this._langKey="en"}static{this.styles=[at,Dt,dt,Z`
      ha-card {
        padding: 14px 16px;
        color: var(--primary-text-color);
        background: var(--kc-surface-card);
      }
      .dl-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        flex-wrap: wrap;
        gap: 8px;
        margin-bottom: 10px;
      }
      .dl-title {
        font-size: var(--kc-card-title-size, 1rem);
        font-weight: 600;
        color: var(--primary-text-color);
      }
      .dl-controls {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 8px;
      }
      .dl-select {
        flex: 1 1 190px;
      }
      .dl-btn-group {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
      }
      .dl-btn {
        border: 1px solid var(--kc-border-strong);
        background: var(--kc-surface-subtle);
        color: var(--primary-text-color);
        border-radius: var(--kc-radius-pill);
        padding: 7px 14px;
        min-height: 40px;
        font-family: inherit;
        font-size: var(--kc-font-s);
        font-weight: 600;
        cursor: pointer;
        transition: border-color 0.15s ease, color 0.15s ease;
      }
      .dl-btn:hover:not(:disabled) {
        border-color: var(--primary-color, #03a9f4);
        color: var(--primary-color, #03a9f4);
      }
      .dl-btn:disabled {
        opacity: 0.55;
        cursor: wait;
      }
      .dl-status {
        margin-top: 8px;
        font-size: var(--kc-font-s);
        color: var(--secondary-text-color);
      }
    `]}static{this.properties={_config:{state:!0},_scope:{state:!0},_busy:{state:!0},_statusText:{state:!0},_statusKind:{state:!0},_resolvedEntity:{state:!0},_resolvedName:{state:!0},_langKey:{state:!0}}}static getStubConfig(){return{type:"custom:kraut-control-report-download-card"}}setConfig(t){this._config=t||{},this._resolvedEntity=this._config.entity||null,this._resolvedName=this._config.name||this._config.growbox||null,this._langKey=this._resolvedLang(),this._hydrateSeq+=1,this._hydrating=!1,this._hydrateAttemptedKey="",this._hydrateRetryAfterMs=0,!this._resolvedEntity&&this._hass&&this._hydrateEntity()}set hass(t){let e=this._langKey;this._hass=t;let r=this._resolvedLang();r!==e&&(this._langKey=r),!this._resolvedEntity&&t&&!this._hydrating&&(`${this._config.growbox||""}|${this._resolvedLang()}`!==this._hydrateAttemptedKey||Date.now()>=this._hydrateRetryAfterMs)&&this._hydrateEntity()}get hass(){return this._hass}getCardSize(){return 2}getGridOptions(){return{columns:"full",rows:"auto",min_columns:6}}_resolvedLang(){return this._config.language||this._hass?.locale?.language||this._hass?.language||"en"}async _hydrateEntity(){if(!this._hass||typeof this._hass.callWS!="function"||this._hydrating)return;let t=++this._hydrateSeq;this._hydrating=!0,this._hydrateAttemptedKey=`${this._config.growbox||""}|${this._resolvedLang()}`;try{let e={type:"kraut_control/phase_tip",language:this._resolvedLang()};this._config.growbox&&(e.growbox=this._config.growbox);let r=await this._hass.callWS(e);if(t!==this._hydrateSeq)return;r?.found&&r.status_entity_id?(this._resolvedEntity=r.status_entity_id,this._hydrateRetryAfterMs=0,!this._resolvedName&&r.growbox&&(this._resolvedName=r.growbox)):this._hydrateRetryAfterMs=Date.now()+15e3}catch{if(t!==this._hydrateSeq)return;this._hydrateRetryAfterMs=Date.now()+15e3}finally{t===this._hydrateSeq&&(this._hydrating=!1)}}async _handleDownload(t){let e=this._config.entity||this._resolvedEntity;if(this._busy||!this._hass||!e)return;let r=yr(this._resolvedLang());this._busy=!0,this._statusText=r.busy,this._statusKind="";try{let a=await Re(this._hass,{entityId:e,growboxName:this._config.name||this._resolvedName||"Growbox",runSelection:this._scope,format:t}),n=r.done.replace("{filename}",a.filename);this._statusText="",this._statusKind="",rt(n,{host:this,kind:"success"})}catch(a){let n=W(a);this._statusText=`${r.error} ${n}`,this._statusKind="is-error"}finally{this._busy=!1}}_onScopeChange(t){let r=t.target?.value;(r==="current"||r==="latest"||r==="all")&&(this._scope=r)}render(){let t=yr(this._langKey),e=!!(this._config.entity||this._resolvedEntity),r=this._busy||!e;return p`
      <ha-card>
        <div class="dl-head">
          <div class="dl-title">⬇ ${t.title}</div>
        </div>
        <div class="dl-controls">
          <select
            id="sel-report-scope"
            class="dl-select kc-select"
            aria-label=${t.scope_label}
            ?disabled=${r}
            .value=${this._scope}
            @change=${this._onScopeChange}
          >
            <option value="current" ?selected=${this._scope==="current"}>
              ${t.scope_current}
            </option>
            <option value="latest" ?selected=${this._scope==="latest"}>
              ${t.scope_latest}
            </option>
            <option value="all" ?selected=${this._scope==="all"}>
              ${t.scope_all}
            </option>
          </select>
          <div class="dl-btn-group">
            <button
              type="button"
              class="dl-btn"
              data-report-format="markdown"
              ?disabled=${r}
              @click=${()=>this._handleDownload("markdown")}
            >
              ⬇ ${t.btn_markdown}
            </button>
            <button
              type="button"
              class="dl-btn"
              data-report-format="json"
              ?disabled=${r}
              @click=${()=>this._handleDownload("json")}
            >
              ⬇ ${t.btn_json}
            </button>
          </div>
        </div>
        ${this._statusText&&this._statusKind==="is-error"?p`<div class="kc-alert is-error" role="alert">
              <span>${this._statusText}</span>
              <button
                type="button"
                class="kc-alert-dismiss"
                aria-label="Dismiss"
                @click=${()=>{this._statusText="",this._statusKind=""}}
              >
                ✕
              </button>
            </div>`:this._statusText?p`<div class="dl-status" role="status">${this._statusText}</div>`:m}
      </ha-card>
    `}};J("kraut-control-report-download-card",Ae);it({type:"kraut-control-report-download-card",name:"KrautControl Grow Report Download",description:"Authenticated 1-click browser downloads for interim and finished grow reports (Markdown, JSON).",preview:!0});var Ee=class extends Y{constructor(){super();this._pinned=!1;this._outsideListening=!1;this._onDocPointerDown=t=>{(typeof t.composedPath=="function"?t.composedPath():[]).includes(this)||this._close()};this._onKeyDown=t=>{t.key==="Escape"&&this._open&&(t.stopPropagation(),this._close())};this.text="",this.label="",this.position="top",this._open=!1}static{this.styles=Z`
    :host {
      display: inline-flex;
      align-items: center;
      position: relative;
      vertical-align: middle;
    }

    .kc-tip-btn {
      appearance: none;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-width: 18px;
      height: 18px;
      padding: 0 4px;
      margin-left: 3px;
      border-radius: 999px;
      border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.42));
      background: var(--secondary-background-color, rgba(127, 127, 127, 0.14));
      color: var(--secondary-text-color, #666);
      font-family: inherit;
      font-size: 11px;
      font-weight: 700;
      line-height: 1;
      cursor: help;
      transition: border-color 0.15s ease, color 0.15s ease, background-color 0.15s ease;
    }

    .kc-tip-btn:hover,
    .kc-tip-btn[aria-expanded="true"] {
      border-color: var(--primary-color, #03a9f4);
      color: var(--primary-color, #03a9f4);
      background: color-mix(in srgb, var(--primary-color, #03a9f4) 12%, transparent);
    }

    .kc-tip-btn:focus-visible {
      outline: 2px solid var(--primary-color, #03a9f4);
      outline-offset: 2px;
    }

    .kc-tip-bubble {
      position: absolute;
      left: 50%;
      z-index: 40;
      width: max-content;
      max-width: min(260px, 78vw);
      padding: 8px 10px;
      border-radius: 8px;
      border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.34));
      background: var(--ha-card-background, var(--card-background-color, #1f242c));
      color: var(--primary-text-color);
      box-shadow: 0 6px 18px rgba(0, 0, 0, 0.22);
      font-size: max(12px, var(--ha-font-size-s, 0.78rem));
      font-weight: 400;
      line-height: 1.4;
      text-align: left;
      white-space: normal;
      overflow-wrap: anywhere;
      pointer-events: none;
      opacity: 0;
      visibility: hidden;
      transition: opacity 0.14s ease, transform 0.14s ease;
    }

    .kc-tip-bubble.is-top {
      bottom: calc(100% + 7px);
      transform: translateX(-50%) translateY(4px);
    }

    .kc-tip-bubble.is-bottom {
      top: calc(100% + 7px);
      transform: translateX(-50%) translateY(-4px);
    }

    .kc-tip-bubble.is-open {
      opacity: 1;
      visibility: visible;
      pointer-events: auto;
      transform: translateX(-50%) translateY(0);
    }

    @media (prefers-reduced-motion: reduce) {
      .kc-tip-bubble,
      .kc-tip-btn {
        transition: none;
      }
    }
  `}static{this.properties={text:{type:String},label:{type:String},position:{type:String},_open:{state:!0}}}disconnectedCallback(){super.disconnectedCallback(),this._removeGlobalListeners()}_addGlobalListeners(){this._outsideListening||typeof document>"u"||(this._outsideListening=!0,document.addEventListener("pointerdown",this._onDocPointerDown,!0),document.addEventListener("keydown",this._onKeyDown,!0))}_removeGlobalListeners(){!this._outsideListening||typeof document>"u"||(this._outsideListening=!1,document.removeEventListener("pointerdown",this._onDocPointerDown,!0),document.removeEventListener("keydown",this._onKeyDown,!0))}_openTip(){this.text&&(this._open=!0,this._addGlobalListeners())}_close(){this._pinned=!1,this._open=!1,this._removeGlobalListeners()}_onMouseEnter(){this._openTip()}_onMouseLeave(){this._pinned||this._close()}_onFocus(){this._openTip()}_onBlur(){this._pinned||this._close()}_onToggleClick(t){t.stopPropagation(),this._pinned&&this._open?this._close():(this._pinned=!0,this._openTip())}render(){if(!this.text)return m;let t=this.position==="bottom"?"bottom":"top";return p`
      <button
        type="button"
        class="kc-tip-btn"
        aria-label=${this.label||"Info"}
        aria-expanded=${this._open?"true":"false"}
        aria-describedby=${this._open?"kc-tip-bubble":m}
        @mouseenter=${this._onMouseEnter}
        @mouseleave=${this._onMouseLeave}
        @focus=${this._onFocus}
        @blur=${this._onBlur}
        @click=${this._onToggleClick}
      >
        <slot>?</slot>
      </button>
      <span
        id="kc-tip-bubble"
        class="kc-tip-bubble is-${t} ${this._open?"is-open":""}"
        role="tooltip"
        aria-hidden=${this._open?"false":"true"}
      >
        ${this.text}
      </span>
    `}};J("kc-tooltip",Ee);var wr={en:{headingFallback:"Controller status",resumeBtn:"Resume Autopilot",resumedToast:"Autopilot resumed",resumeError:"Could not resume Autopilot:",waiting:"Waiting for KrautControl status\u2026",unavailable:"Status unavailable",heldPrefix:"Manual hold:",pausedDevices:"{count} paused",states:{optimal:"Optimal",out_of_range:"Out of target",cooling_passive:"Cooling (passive exhaust)",cooling_active:"Cooling (active)",heating:"Heating",humidifying:"Humidifying",dehumidifying:"Dehumidifying",pre_dark_purge:"Pre-Dark Purge",paused_door_open:"Paused (door open)",paused_window_open:"Paused (room window open)",paused_maintenance:"Maintenance pause",inspection_light:"Inspection light active",manual_override:"Manual override hold",advisor_observing:"Advisor observing",standby:"Standby",fault_empty_tank:"Check appliance water tank",emergency_thermal_cutoff:"Emergency thermal light cutoff",emergency_leak_lockout:"Emergency water-leak lockout",unknown:"Unknown",unavailable:"Unavailable"},priorities:{P0:"P0 Safety: Emergency cutoffs (over-temperature, water leak, flowering dark guard) \u2014 highest priority.",P1:"P1 Mold Guard: Botrytis dew-point & high-RH ceiling protection.",P2:"P2 Climate: Active temperature, humidity, and Leaf-VPD regulation.",P3:"P3 Optimization: Passive exhaust, baseline airflow, and CO2 enrichment.",P4:"P4 Convenience: Quiet hours and comfort limits."}},de:{headingFallback:"Regler-Status",resumeBtn:"Autopilot fortsetzen",resumedToast:"Autopilot fortgesetzt",resumeError:"Autopilot konnte nicht fortgesetzt werden:",waiting:"Warte auf KrautControl-Status\u2026",unavailable:"Status nicht verf\xFCgbar",heldPrefix:"Manuelle Haltezeit:",pausedDevices:"{count} pausiert",states:{optimal:"Optimal",out_of_range:"Au\xDFerhalb Zielband",cooling_passive:"K\xFChlung (Passive Abluft)",cooling_active:"K\xFChlung (Aktiv)",heating:"Heizen",humidifying:"Befeuchten",dehumidifying:"Entfeuchten",pre_dark_purge:"Pre-Dark Purge",paused_door_open:"Pausiert (Zeltt\xFCr offen)",paused_window_open:"Pausiert (Raumfenster offen)",paused_maintenance:"Wartungspause",inspection_light:"Inspektionslicht aktiv",manual_override:"Manuelle \xDCbersteuerung",advisor_observing:"Advisor beobachtet",standby:"Standby",fault_empty_tank:"Wassertank pr\xFCfen",emergency_thermal_cutoff:"Thermische Licht-Notabschaltung",emergency_leak_lockout:"Not-Aus Wasserleck",unknown:"Unbekannt",unavailable:"Nicht verf\xFCgbar"},priorities:{P0:"P0 Sicherheit: Notabschaltungen (\xDCbertemperatur, Wasserleck, Bl\xFCte-Nachtschutz) \u2014 h\xF6chste Priorit\xE4t.",P1:"P1 Schimmelschutz: Schutz vor Kondensation, Taupunkt-Unterschreitung und Schimmel-Feuchtegrenze.",P2:"P2 Klima: Aktive Temperatur-, Luftfeuchte- und Blatt-VPD-Regelung.",P3:"P3 Optimierung: Passive Abluft, Grundumluft und CO2-Anreicherung.",P4:"P4 Komfort: Nachtruhe und Komfort-Begrenzungen."}}},Hi=new Set(["paused_maintenance","paused_door_open","paused_window_open","manual_override","inspection_light"]);function Bi(s){switch(s){case"optimal":return{tone:"green",icon:"mdi:check-circle-outline"};case"cooling_passive":return{tone:"blue",icon:"mdi:fan"};case"cooling_active":return{tone:"blue",icon:"mdi:snowflake"};case"heating":return{tone:"blue",icon:"mdi:fire"};case"humidifying":return{tone:"blue",icon:"mdi:water-plus"};case"dehumidifying":return{tone:"blue",icon:"mdi:water-minus"};case"pre_dark_purge":return{tone:"blue",icon:"mdi:weather-sunset-down"};case"out_of_range":return{tone:"amber",icon:"mdi:alert-outline"};case"paused_door_open":return{tone:"amber",icon:"mdi:door-open"};case"paused_window_open":return{tone:"amber",icon:"mdi:window-open-variant"};case"paused_maintenance":return{tone:"amber",icon:"mdi:pause-circle-outline"};case"inspection_light":return{tone:"amber",icon:"mdi:flashlight"};case"manual_override":return{tone:"orange",icon:"mdi:hand-back-left-outline"};case"emergency_leak_lockout":return{tone:"red",icon:"mdi:water-alert"};case"emergency_thermal_cutoff":return{tone:"red",icon:"mdi:thermometer-alert"};case"fault_empty_tank":return{tone:"red",icon:"mdi:cup-off-outline"};case"advisor_observing":return{tone:"cyan",icon:"mdi:eye-outline"};default:return{tone:"grey",icon:"mdi:power-standby"}}}function Ui(s){if(typeof s!="string"||!s.trim())return null;let i=/^P([0-4])/i.exec(s.trim());return i?`P${i[1]}`:null}function Gi(s,i){if(!i||!s)return!1;if(Hi.has(s.state))return!0;let t=s.attributes??{};if(t.maintenance_pause_active===!0||t.inspection_light_active===!0||t.manual_override_active===!0)return!0;let e=Number(t.excluded_actuators_count??0);return Number.isFinite(e)&&e>0}function kr(s){return String(s||"en").trim().toLowerCase().replace("_","-").split("-")[0]==="de"?"de":"en"}var je=class extends Y{constructor(){super();this._hass=null;this._hydrating=!1;this._hydrateSeq=0;this._hydrateAttemptedKey="";this._hydrateRetryAfterMs=0;this._config={},this._resolvedEntity=null,this._busy=!1,this._error=null,this._stateSig=""}static{this.styles=[at,dt,Z`
      ha-card {
        position: relative;
        overflow: visible;
        padding: 12px 14px 12px 16px;
        color: var(--primary-text-color);
        background: var(--kc-surface-card);
        border-left: 4px solid var(--kc-status-accent, var(--kc-divider));
      }

      ha-card.tone-green {
        --kc-status-accent: var(--success-color, #4caf50);
      }
      ha-card.tone-blue {
        --kc-status-accent: var(--info-color, #2196f3);
      }
      ha-card.tone-amber {
        --kc-status-accent: var(--warning-color, #ff9800);
      }
      ha-card.tone-orange {
        --kc-status-accent: #fb8c00;
      }
      ha-card.tone-red {
        --kc-status-accent: var(--error-color, #e53935);
      }
      ha-card.tone-cyan {
        --kc-status-accent: #00acc1;
      }
      ha-card.tone-grey {
        --kc-status-accent: var(--disabled-text-color, #9e9e9e);
      }

      .st-main {
        display: flex;
        align-items: flex-start;
        gap: 12px;
      }

      .st-icon-wrap {
        flex: 0 0 38px;
        width: 38px;
        height: 38px;
        border-radius: 50%;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        color: var(--kc-status-accent);
        background: color-mix(in srgb, var(--kc-status-accent) 14%, transparent);
        --mdc-icon-size: 22px;
        cursor: pointer;
        border: none;
        padding: 0;
      }

      .st-body {
        flex: 1 1 auto;
        min-width: 0;
        cursor: pointer;
      }

      .st-top-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        flex-wrap: wrap;
      }

      .st-state-title {
        font-size: var(--kc-font-l, 1rem);
        font-weight: 600;
        line-height: var(--kc-lh-tight);
        color: var(--primary-text-color);
        word-break: break-word;
      }

      .st-meta-badges {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        flex-wrap: wrap;
      }

      .st-prio {
        display: inline-flex;
        align-items: center;
        gap: 2px;
        padding: 2px 8px;
        border-radius: var(--kc-radius-pill);
        font-size: var(--kc-font-xs);
        font-weight: 700;
        line-height: 1.25;
        letter-spacing: 0.02em;
      }
      .st-prio.prio-p0 {
        background: color-mix(in srgb, var(--error-color, #e53935) 18%, transparent);
        color: var(--error-color, #e53935);
      }
      .st-prio.prio-p1 {
        background: color-mix(in srgb, #f4511e 18%, transparent);
        color: #f4511e;
      }
      .st-prio.prio-p2 {
        background: color-mix(in srgb, var(--warning-color, #ff9800) 18%, transparent);
        color: color-mix(in srgb, var(--warning-color, #e65100) 75%, var(--primary-text-color));
      }
      .st-prio.prio-p3 {
        background: color-mix(in srgb, #26a69a 18%, transparent);
        color: color-mix(in srgb, #00897b 65%, var(--primary-text-color));
      }
      .st-prio.prio-p4 {
        background: color-mix(in srgb, #5c6bc0 18%, transparent);
        color: color-mix(in srgb, #5c6bc0 65%, var(--primary-text-color));
      }

      .st-paused-chip {
        display: inline-flex;
        align-items: center;
        padding: 2px 8px;
        border-radius: var(--kc-radius-pill);
        font-size: var(--kc-font-xs);
        font-weight: 600;
        background: color-mix(in srgb, var(--warning-color, #ff9800) 16%, transparent);
        border: 1px solid color-mix(in srgb, var(--warning-color, #ff9800) 45%, transparent);
        color: var(--primary-text-color);
      }

      .st-reason {
        margin-top: 3px;
        font-size: var(--kc-font-m, 0.875rem);
        line-height: var(--kc-lh-normal);
        color: var(--secondary-text-color);
        white-space: normal;
        overflow-wrap: anywhere;
      }

      .st-actions {
        margin-top: 10px;
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
      }

      .st-resume-btn {
        appearance: none;
        display: inline-flex;
        align-items: center;
        gap: 6px;
        min-height: 36px;
        padding: 6px 14px;
        border-radius: var(--kc-radius-pill);
        border: 1px solid color-mix(in srgb, var(--warning-color, #ff9800) 60%, transparent);
        background: color-mix(in srgb, var(--warning-color, #ff9800) 16%, transparent);
        color: var(--primary-text-color);
        font-family: inherit;
        font-size: var(--kc-font-s);
        font-weight: 600;
        cursor: pointer;
        --mdc-icon-size: 18px;
        transition: background-color 0.15s ease, border-color 0.15s ease;
      }

      .st-resume-btn:hover:not(:disabled) {
        background: color-mix(in srgb, var(--warning-color, #ff9800) 26%, transparent);
        border-color: var(--warning-color, #ff9800);
      }

      .st-resume-btn:disabled {
        opacity: 0.55;
        cursor: wait;
      }

      .st-hint {
        font-size: var(--kc-font-m);
        color: var(--secondary-text-color);
      }
    `]}static{this.properties={_config:{state:!0},_resolvedEntity:{state:!0},_busy:{state:!0},_error:{state:!0},_stateSig:{state:!0}}}static getStubConfig(){return{type:"custom:kraut-control-status-card"}}setConfig(t){this._config=t||{},this._resolvedEntity=this._config.entity||null,this._hydrateSeq+=1,this._hydrating=!1,this._hydrateAttemptedKey="",this._hydrateRetryAfterMs=0,this._error=null,this._syncStateSignature(),!this._resolvedEntity&&this._hass&&this._hydrateEntity()}set hass(t){this._hass=t,this._syncStateSignature(),!this._resolvedEntity&&t&&!this._hydrating&&(`${this._config.growbox||""}|${this._resolvedLang()}`!==this._hydrateAttemptedKey||Date.now()>=this._hydrateRetryAfterMs)&&this._hydrateEntity()}get hass(){return this._hass}getCardSize(){return 2}getGridOptions(){return{columns:"full",rows:"auto"}}_resolvedLang(){return this._config.language||this._hass?.locale?.language||this._hass?.language||"en"}_entityId(){return this._config.entity||this._resolvedEntity||null}_syncStateSignature(){let t=this._resolvedLang(),e=this._entityId(),r=e&&this._hass?.states?this._hass.states[e]:void 0,a=r?.attributes??{},n=[t,e||"",r?.state??"",String(a.status_reason??""),String(a.active_priority??""),String(a.advisor_recommendation??""),String(a.excluded_actuators_count??""),String(a.maintenance_pause_active??""),String(a.inspection_light_active??""),String(a.manual_override_active??""),Array.isArray(a.manual_override_names)?a.manual_override_names.join(","):""].join("|");n!==this._stateSig&&(this._stateSig=n)}async _hydrateEntity(){if(!this._hass||typeof this._hass.callWS!="function"||this._hydrating)return;let t=++this._hydrateSeq;this._hydrating=!0,this._hydrateAttemptedKey=`${this._config.growbox||""}|${this._resolvedLang()}`;try{let e={type:"kraut_control/phase_tip",language:this._resolvedLang()};this._config.growbox&&(e.growbox=this._config.growbox);let r=await this._hass.callWS(e);if(t!==this._hydrateSeq)return;r?.found&&r.status_entity_id?(this._resolvedEntity=r.status_entity_id,this._hydrateRetryAfterMs=0,this._syncStateSignature()):this._hydrateRetryAfterMs=Date.now()+15e3}catch{if(t!==this._hydrateSeq)return;this._hydrateRetryAfterMs=Date.now()+15e3}finally{t===this._hydrateSeq&&(this._hydrating=!1)}}_openMoreInfo(){let t=this._entityId();t&&this.dispatchEvent(new CustomEvent("hass-more-info",{bubbles:!0,composed:!0,detail:{entityId:t}}))}_onBodyKeyDown(t){(t.key==="Enter"||t.key===" ")&&(t.preventDefault(),this._openMoreInfo())}async _onResumeClick(t){t.stopPropagation();let e=this._config.resume_entity;if(!this._hass||!e||this._busy)return;let r=wr[kr(this._resolvedLang())];this._busy=!0,this._error=null;try{typeof this._hass.callService=="function"?await this._hass.callService("button","press",{entity_id:e}):typeof this._hass.callWS=="function"&&await this._hass.callWS({type:"call_service",domain:"button",service:"press",service_data:{entity_id:e}}),rt(r.resumedToast,{host:this,kind:"success"})}catch(a){this._error=`${r.resumeError} ${W(a)}`}finally{this._busy=!1}}_formatStateTitle(t,e){if(typeof this._hass?.formatEntityState=="function")try{let r=this._hass.formatEntityState(t);if(r&&r!==t.state)return r}catch{}return e.states[t.state]||t.state}_buildSubtitle(t,e){let r=t.attributes??{},a=t.state;if(a==="advisor_observing"){let l=String(r.advisor_recommendation??"").trim();if(l)return l}let n=Array.isArray(r.manual_override_names)?r.manual_override_names.map(l=>String(l)).filter(Boolean):[];if(a==="manual_override"&&n.length>0)return`${e.heldPrefix} ${n.join(", ")}`;let o=String(r.status_reason??"").trim();return o||(a==="unavailable"||a==="unknown"?e.unavailable:"")}render(){let t=wr[kr(this._resolvedLang())],e=this._entityId(),r=e&&this._hass?.states?this._hass.states[e]:void 0;if(!r)return p`
        <ha-card class="tone-grey">
          <div class="st-hint">${t.waiting}</div>
        </ha-card>
      `;let a=r.attributes??{},n=Bi(r.state),o=this._formatStateTitle(r,t),l=this._buildSubtitle(r,t),c=Ui(a.active_priority),u=c&&t.priorities[c]||"",d=Number(a.excluded_actuators_count??0),h=Array.isArray(a.excluded_actuator_names)?a.excluded_actuator_names.map(b=>String(b)).filter(Boolean):[],g=Gi(r,this._config.resume_entity);return p`
      <ha-card class="tone-${n.tone}">
        <div class="st-main">
          <button
            type="button"
            class="st-icon-wrap"
            aria-label=${this._config.name||t.headingFallback}
            @click=${this._openMoreInfo}
          >
            <ha-icon icon=${n.icon}></ha-icon>
          </button>

          <div
            class="st-body"
            role="button"
            tabindex="0"
            @click=${this._openMoreInfo}
            @keydown=${this._onBodyKeyDown}
          >
            <div class="st-top-row">
              <span class="st-state-title">${o}</span>
              <span class="st-meta-badges">
                ${Number.isFinite(d)&&d>0?p`
                      <span
                        class="st-paused-chip"
                        title=${h.join(", ")}
                      >
                        ${t.pausedDevices.replace("{count}",String(d))}
                      </span>
                    `:m}
                ${c?p`
                      <span class="st-prio prio-${c.toLowerCase()}">
                        ${c}
                        ${u?p`<kc-tooltip
                              label=${c}
                              text=${u}
                            ></kc-tooltip>`:m}
                      </span>
                    `:m}
              </span>
            </div>

            ${l?p`<div class="st-reason">${l}</div>`:m}
          </div>
        </div>

        ${g?p`
              <div class="st-actions">
                <button
                  type="button"
                  class="st-resume-btn"
                  data-action="resume-autopilot"
                  ?disabled=${this._busy}
                  @click=${this._onResumeClick}
                >
                  <ha-icon icon="mdi:play"></ha-icon>
                  ${t.resumeBtn}
                </button>
              </div>
            `:m}

        ${this._error?p`
              <div class="kc-alert is-error" role="alert">
                <span>${this._error}</span>
                <button
                  type="button"
                  class="kc-alert-dismiss"
                  aria-label="Dismiss"
                  @click=${()=>{this._error=null}}
                >
                  ✕
                </button>
              </div>
            `:m}
      </ha-card>
    `}};J("kraut-control-status-card",je);it({type:"kraut-control-status-card",name:"KrautControl Controller Status",description:"Multi-line growbox controller status card with semantic accent bar, P0\u2013P4 priority context, and direct Resume Autopilot action.",preview:!0});var Wi=6e4;function qi(s,i){let t=i.trim();if(!t)return s||"/";if(t.startsWith("/"))return t;let r=(s||"").replace(/\/+$/,"").split("/").filter(Boolean);return r.length>=2?`/${r.slice(0,-1).join("/")}/${t}`:r.length===1?`/${r[0]}/${t}`:`/${t}`}function Vi(s){let i=s.labels??{},t=Math.max(1,Number(s.run_day??1)),e=Math.max(0,Number(s.snapshot_count??0)),r=Math.max(0,Number(s.journal_count??0)),a=[(i.day_count??"Day {count}").replace("{count}",String(t))];if(s.has_camera||e>0){let o=e===1?i.photo_singular??"{count} photo":i.photo_plural??"{count} photos";a.push(o.replace("{count}",String(e)))}let n=r===1?i.note_singular??"{count} note":i.note_plural??"{count} notes";return a.push(n.replace("{count}",String(r))),a.join(" \xB7 ")}function Zi(s){let i=s.labels??{},t=Math.max(0,Number(s.devices_total??0)),e=Math.max(0,Number(s.devices_active??0)),r=Math.max(0,Number(s.devices_paused??0));if(t===0)return i.no_devices??"Offsets & tuning";let a=(i.active_count??"{count} active").replace("{count}",String(e)),n=(i.paused_count??"{count} paused").replace("{count}",String(r));return`${a} \xB7 ${n}`}var Pe=class extends Y{constructor(){super();this._hass=null;this._lastFetchKey="";this._fetchSeq=0;this._retryAfterMs=0;this._timerId=null;this._config={},this._data=null,this._loading=!1,this._error=null}static{this.styles=[at,yt,dt,Z`
      ha-card {
        overflow: hidden;
        padding: 4px 0;
        background: var(--kc-surface-card);
        color: var(--primary-text-color);
      }

      .nav-list {
        display: flex;
        flex-direction: column;
      }

      .nav-row {
        display: flex;
        align-items: center;
        gap: 12px;
        width: 100%;
        min-height: 56px;
        padding: 10px 14px;
        margin: 0;
        border: none;
        border-bottom: 1px solid var(--kc-divider);
        background: transparent;
        color: inherit;
        font: inherit;
        text-align: left;
        cursor: pointer;
        transition: background-color 0.14s ease;
      }

      .nav-row:last-child {
        border-bottom: none;
      }

      .nav-row:hover {
        background: var(--kc-surface-hover);
      }

      .nav-row:focus-visible {
        outline: none;
        box-shadow: inset var(--kc-focus-ring);
      }

      .nav-icon-wrap {
        width: 36px;
        height: 36px;
        border-radius: 50%;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        background: color-mix(
          in srgb,
          var(--primary-color, #03a9f4) 14%,
          transparent
        );
        color: var(--primary-color, #03a9f4);
      }

      .nav-icon-wrap.is-journal {
        background: color-mix(in srgb, #26a69a 16%, transparent);
        color: #26a69a;
      }

      .nav-icon-wrap.is-warn {
        background: color-mix(
          in srgb,
          var(--warning-color, #ff9800) 18%,
          transparent
        );
        color: var(--warning-color, #ff9800);
      }

      .nav-icon-wrap.is-danger {
        background: color-mix(
          in srgb,
          var(--error-color, #e53935) 18%,
          transparent
        );
        color: var(--error-color, #e53935);
      }

      .nav-icon-wrap ha-icon {
        --mdc-icon-size: 20px;
      }

      .nav-text {
        flex: 1 1 auto;
        min-width: 0;
        display: flex;
        flex-direction: column;
        gap: 2px;
      }

      .nav-title {
        font-size: var(--kc-font-m);
        font-weight: 600;
        line-height: 1.25;
        color: var(--primary-text-color);
      }

      .nav-sub {
        font-size: var(--kc-font-s);
        line-height: 1.3;
        color: var(--secondary-text-color);
        font-variant-numeric: tabular-nums;
      }

      .nav-right {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        flex-shrink: 0;
      }

      .nav-badge {
        display: inline-flex;
        align-items: center;
        padding: 2px 8px;
        border-radius: var(--kc-radius-pill);
        font-size: var(--kc-font-xs);
        font-weight: 600;
        line-height: 1.3;
        font-variant-numeric: tabular-nums;
      }

      .nav-badge.is-warn {
        background: color-mix(
          in srgb,
          var(--warning-color, #ff9800) 18%,
          transparent
        );
        color: var(--warning-color, #f57c00);
        border: 1px solid
          color-mix(in srgb, var(--warning-color, #ff9800) 45%, transparent);
      }

      .nav-badge.is-danger {
        background: color-mix(
          in srgb,
          var(--error-color, #e53935) 16%,
          transparent
        );
        color: var(--error-color, #e53935);
        border: 1px solid
          color-mix(in srgb, var(--error-color, #e53935) 45%, transparent);
      }

      .nav-chevron {
        --mdc-icon-size: 20px;
        color: var(--secondary-text-color);
        opacity: 0.72;
      }

      .nav-empty {
        padding: 12px 14px;
        font-size: var(--kc-font-m);
        color: var(--secondary-text-color);
      }

      .nav-err-wrap {
        padding: 10px 14px;
      }
    `]}static{this.properties={_config:{state:!0},_data:{state:!0},_loading:{state:!0},_error:{state:!0}}}static getStubConfig(){return{type:"custom:kraut-control-nav-card",journal_path:"growbox-journal",devices_path:"growbox-devices"}}connectedCallback(){if(super.connectedCallback(),this._timerId===null){let t=setInterval(()=>{typeof document<"u"&&document.visibilityState==="hidden"||(this._lastFetchKey="",this._maybeRefresh())},Wi);typeof t=="object"&&t!==null&&"unref"in t&&t.unref?.(),this._timerId=t}}disconnectedCallback(){super.disconnectedCallback(),this._timerId!==null&&(clearInterval(this._timerId),this._timerId=null)}setConfig(t){this._config=t||{},this._lastFetchKey="",this._retryAfterMs=0,this._hass&&this._maybeRefresh()}set hass(t){this._hass=t,t&&this._maybeRefresh()}get hass(){return this._hass}getCardSize(){return 2}getGridOptions(){return{columns:"full",rows:"auto"}}_resolvedLang(){return this._config.language||this._hass?.locale?.language||this._hass?.language||"en"}_computeWatchKey(){let t=this._resolvedLang(),e=this._config.growbox||"",r=this._config.entity||"",a=this._hass?.states,n=this._data?.status_entity_id||r,o=this._data?.run_day_entity_id||"",l=this._data?.phase_entity_id||"",c=n&&a?a[n]:void 0,u=c?`${c.state}|${String(c.attributes?.excluded_actuators_count??"")}|${String(c.attributes?.manual_override_active??"")}|${c.last_updated??""}`:"",d=o&&a?a[o]?.state??"":"",h=l&&a?a[l]?.state??"":"",g=(this._data?.actuator_entity_ids??[]).map(b=>a?a[b]?.state??"":"").join(",");return`${t}|${e}|${r}|${u}|${d}|${h}|${g}`}async _maybeRefresh(){if(!this._hass||typeof this._hass.callWS!="function")return;let t=this._computeWatchKey();if(t===this._lastFetchKey&&(this._data!==null||this._loading||Date.now()<this._retryAfterMs))return;this._lastFetchKey=t;let e=++this._fetchSeq;this._loading=!0,this._error=null;try{let r={type:"kraut_control/nav_summary",language:this._resolvedLang()};this._config.growbox&&(r.growbox=this._config.growbox),this._config.entity&&(r.entity_id=this._config.entity);let a=await this._hass.callWS(r);if(e!==this._fetchSeq)return;this._data=a,this._retryAfterMs=0,this._lastFetchKey=this._computeWatchKey()}catch(r){if(e!==this._fetchSeq)return;this._error=W(r),this._retryAfterMs=Date.now()+15e3}finally{e===this._fetchSeq&&(this._loading=!1)}}_lbl(t,e){return this._data?.labels?.[t]??e}_navigate(t){if(!t||typeof window>"u")return;let e=qi(window.location?.pathname??"",t);window.history&&typeof window.history.pushState=="function"&&window.history.pushState(null,"",e),window.dispatchEvent(new CustomEvent("location-changed",{detail:{replace:!1}}))}render(){if(this._error)return p`
        <ha-card>
          <div class="nav-err-wrap">
            <div class="kc-alert is-error" role="alert">
              <span class="kc-alert-msg">${this._error}</span>
            </div>
          </div>
        </ha-card>
      `;if(this._data&&!this._data.found)return p`
        <ha-card>
          <div class="nav-empty">
            ${this._data.empty_message||"No active KrautControl growbox found."}
          </div>
        </ha-card>
      `;let t=this._data,e=this._config.journal_path,r=this._config.devices_path,a=this._config.show_devices!==!1&&!!r,n=Number(t?.devices_paused??0),o=Number(t?.devices_fault??0),l=t?Vi(t):this._lbl("loading","Loading\u2026"),c=t?Zi(t):this._lbl("loading","Loading\u2026"),u=o>0?"is-danger":n>0?"is-warn":"";return p`
      <ha-card>
        <div class="nav-list">
          ${e?p`
                <button
                  type="button"
                  class="nav-row"
                  data-nav="journal"
                  @click=${()=>this._navigate(e)}
                >
                  <span class="nav-icon-wrap is-journal" aria-hidden="true">
                    <ha-icon icon="mdi:notebook-edit-outline"></ha-icon>
                  </span>
                  <span class="nav-text">
                    <span class="nav-title">
                      ${this._lbl("journal_title","Journal & History")}
                    </span>
                    <span class="nav-sub">${l}</span>
                  </span>
                  <span class="nav-right" aria-hidden="true">
                    <ha-icon
                      class="nav-chevron"
                      icon="mdi:chevron-right"
                    ></ha-icon>
                  </span>
                </button>
              `:m}
          ${a?p`
                <button
                  type="button"
                  class="nav-row"
                  data-nav="devices"
                  @click=${()=>this._navigate(r)}
                >
                  <span
                    class="nav-icon-wrap ${u}"
                    aria-hidden="true"
                  >
                    <ha-icon icon="mdi:devices"></ha-icon>
                  </span>
                  <span class="nav-text">
                    <span class="nav-title">
                      ${this._lbl("devices_title","Devices & Control")}
                    </span>
                    <span class="nav-sub">${c}</span>
                  </span>
                  <span class="nav-right">
                    ${o>0?p`
                          <span class="nav-badge is-danger">
                            ${this._lbl("fault_badge","{count} fault").replace("{count}",String(o))}
                          </span>
                        `:n>0?p`
                            <span class="nav-badge is-warn">
                              ${this._lbl("paused_badge","{count} paused").replace("{count}",String(n))}
                            </span>
                          `:m}
                    <ha-icon
                      class="nav-chevron"
                      icon="mdi:chevron-right"
                      aria-hidden="true"
                    ></ha-icon>
                  </span>
                </button>
              `:m}
        </div>
      </ha-card>
    `}};J("kraut-control-nav-card",Pe);it({type:"kraut-control-nav-card",name:"KrautControl Subview Navigation",description:"Reactive live navigation rows linking to a growbox's Journal & History and Devices & Control subviews with live photo, note, and pause counters.",preview:!0});var ft=400,pt=160,Cr=90,Yi=300*1e3,Ji={"6h":6,"24h":24,"7d":168},Sr={vpd:"#0ea5e9",temp:"#f59e0b",rh:"#3b82f6"};function Yt(s){if(typeof s=="number")return Number.isFinite(s)?Math.abs(s)<1e12?s*1e3:s:null;if(typeof s=="string"){let i=s.trim();if(!i)return null;let t=Number(i);if(Number.isFinite(t))return Math.abs(t)<1e12?t*1e3:t;let e=Date.parse(i);return Number.isFinite(e)?e:null}return null}function Ft(s){if(typeof s=="number")return Number.isFinite(s)?s:null;if(typeof s=="string"){let i=s.trim();if(!i||i==="unknown"||i==="unavailable"||i==="none")return null;let t=Number(i);return Number.isFinite(t)?t:null}return null}function Qi(s,i){if(!s||typeof s!="object")return[];let t=s[i];if(!Array.isArray(t))return[];let e=[];for(let a of t){if(!a||typeof a!="object")continue;let n=a,o="s"in n?n.s:n.state,l=Ft(o);if(l===null)continue;let c=n.lu??n.lc??n.last_updated??n.last_changed??null,u=Yt(c);u!==null&&e.push({t:u,v:l})}e.sort((a,n)=>a.t-n.t);let r=[];for(let a of e)r.length>0&&r[r.length-1].t===a.t?r[r.length-1]=a:r.push(a);return r}function Xi(s,i){if(!s||typeof s!="object")return[];let t=s[i];if(!Array.isArray(t))return[];let e=[];for(let r of t){if(!r||typeof r!="object")continue;let a=r,n=Yt(a.start??a.end??null);if(n===null)continue;let o=Ft(a.mean),l=Ft(a.state),c=o??l;if(c===null)continue;let u={t:n,v:c},d=Ft(a.min),h=Ft(a.max);d!==null&&h!==null&&(u.min=Math.min(d,c),u.max=Math.max(h,c)),e.push(u)}return e.sort((r,a)=>r.t-a.t),e}function ta(s,i=Cr){if(s.length<=i*2||i<2)return[...s];let t=s[0],e=s[s.length-1],r=s.length-2,a=Math.max(1,i-1),n=r/a,o=[t];for(let l=0;l<a;l++){let c=1+Math.floor(l*n),u=Math.min(s.length-1,1+Math.floor((l+1)*n));if(c>=u)continue;let d=c,h=c;for(let g=c+1;g<u;g++)s[g].v<s[d].v&&(d=g),s[g].v>s[h].v&&(h=g);d===h?o.push(s[d]):d<h?o.push(s[d],s[h]):o.push(s[h],s[d])}return o.push(e),o}function ea(s,i,t){if(!t||i<=s)return[];if(Array.isArray(t.dark_intervals)){let u=[];for(let d of t.dark_intervals){if(!Array.isArray(d)||d.length<2)continue;let h=Yt(d[0]),g=Yt(d[1]);if(h===null||g===null||g<=h)continue;let b=Math.max(h,s),f=Math.min(g,i);f>b&&u.push({startMs:b,endMs:f})}return u.sort((d,h)=>d.startMs-h.startMs),u}let e=t.photoperiod;if(!e)return[];if(e.mode==="continuous_dark"||e.hours_on<=0)return[{startMs:s,endMs:i}];if(e.mode==="continuous_light"||e.hours_on>=24)return[];let r=864e5,a=(e.tz_offset_minutes??0)*6e4,n=(e.lights_on_minutes%1440+1440)%1440*6e4,o=Math.max(0,Math.min(24,e.hours_on))*36e5,l=Math.floor((s+a)/r)*r-a-r,c=[];for(let u=l;u<=i+r;u+=r){let d=u+n,h=d+o,g=d+r,b=Math.max(h,s),f=Math.min(g,i);f>b&&c.push({startMs:b,endMs:f})}return c}function ra(s,i,t){if(i<=s)return[];let e=[],r=s;for(let a of t){let n=Math.max(a.startMs,s),o=Math.min(a.endMs,i);o<=n||(n>r&&e.push({startMs:r,endMs:n,isDark:!1}),e.push({startMs:n,endMs:o,isDark:!0}),r=Math.max(r,o))}return r<i&&e.push({startMs:r,endMs:i,isDark:!1}),e}function ia(s,i){for(let t of i)if(s>=t.startMs&&s<=t.endMs)return!0;return!1}function aa(s){if(!Number.isFinite(s)||s<=0)return 1;let t=10**Math.floor(Math.log10(s)),e=s/t,r=1;return e<=1?r=1:e<=2?r=2:e<=2.5?r=2.5:e<=5?r=5:r=10,r*t}function sa(s,i,t){let e=[];for(let g of i)e.push(g.v),g.min!==void 0&&e.push(g.min),g.max!==void 0&&e.push(g.max);if(t&&(s==="vpd"&&t.vpd_kpa?e.push(t.vpd_kpa[0],t.vpd_kpa[1]):s==="temp"?e.push(t.day_temp_c[0],t.day_temp_c[1],t.night_temp_c[0],t.night_temp_c[1]):s==="rh"&&e.push(t.rh_pct[0],t.rh_pct[1],t.hard_max_rh_pct)),e.length===0)return s==="vpd"?{min:.4,max:1.8,ticks:[.4,.8,1.2,1.6]}:s==="temp"?{min:18,max:28,ticks:[18,20,22,24,26,28]}:{min:40,max:80,ticks:[40,50,60,70,80]};let r=Math.min(...e),a=Math.max(...e),n=s==="vpd"?.6:s==="temp"?6:20;if(a-r<n){let g=(r+a)/2;r=g-n/2,a=g+n/2}let o=(a-r)*.12;r-=o,a+=o,s==="vpd"?r=Math.max(0,r):s==="rh"&&(r=Math.max(0,r),a=Math.min(100,a));let l=aa((a-r)/4),c=s==="vpd"||s==="rh"?Math.max(0,Math.floor(r/l)*l):Math.floor(r/l)*l,u=s==="rh"?Math.min(100,Math.ceil(a/l)*l):Math.ceil(a/l)*l,d=[],h=s==="vpd"?2:1;for(let g=c;g<=u+l*.001;g+=l){let b=Number(g.toFixed(h));if((d.length===0||d[d.length-1]!==b)&&d.push(b),d.length>8)break}return{min:d[0]??c,max:d[d.length-1]??u,ticks:d}}function na(s,i){if(s.length===0)return-1;let t=0,e=s.length-1;for(;t<e;){let r=t+e>>1;s[r].t<i?t=r+1:e=r}if(t>0){let r=Math.abs(s[t-1].t-i),a=Math.abs(s[t].t-i);if(r<=a)return t-1}return t}function oa(s,i,t,e=!0){if(s===null||!Number.isFinite(s)||!t)return"neutral";let r=null;return i==="vpd"?r=t.vpd_kpa:i==="temp"?r=e?t.day_temp_c:t.night_temp_c:i==="rh"&&(r=t.rh_pct),r?s<r[0]?"below":s>r[1]?"above":"in_range":"neutral"}function la(s){if(s&&typeof s=="object"&&s.code==="unknown_command")return!0;let i=W(s).toLowerCase();return i.includes("unknown command")||i.includes("unknown_command")||i.includes("recorder")}function ut(s,i,t){let e=s.toFixed(t);return i.toLowerCase().startsWith("de")?e.replace(".",","):e}function se(s,i,t){return s===null||!Number.isFinite(s)?"\u2014":i==="vpd"?`${ut(s,t,2)} kPa`:i==="temp"?`${ut(s,t,1)} \xB0C`:`${ut(s,t,0)} %`}function Zt(s,i,t){return i==="vpd"?`${ut(s[0],t,2)}\u2013${ut(s[1],t,2)} kPa`:i==="temp"?`${ut(s[0],t,1)}\u2013${ut(s[1],t,1)} \xB0C`:`${ut(s[0],t,0)}\u2013${ut(s[1],t,0)} %`}function ca(s,i,t){let e=t.toLowerCase().startsWith("de")?"de-DE":"en-GB",r=new Date(s);return i==="7d"?new Intl.DateTimeFormat(e,{weekday:"short",day:"numeric"}).format(r):new Intl.DateTimeFormat(e,{hour:"2-digit",minute:"2-digit",hour12:!1}).format(r)}function da(s,i,t){let e=t.toLowerCase().startsWith("de")?"de-DE":"en-GB",r=new Date(s);return i==="7d"?new Intl.DateTimeFormat(e,{weekday:"short",day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit",hour12:!1}).format(r):new Intl.DateTimeFormat(e,{hour:"2-digit",minute:"2-digit",hour12:!1}).format(r)}var De=class extends Y{constructor(){super();this._hass=null;this._lastMetaKey="";this._lastLiveKey="";this._lastSeriesKey="";this._metaSeq=0;this._seriesSeq=0;this._retryAfterMs=0;this._metricChosenByUser=!1;this._timerId=null;this._config={},this._meta=null,this._metric="vpd",this._range="24h",this._series=[];let t=Date.now();this._windowEndMs=t,this._windowStartMs=t-24*36e5,this._loadingMeta=!1,this._loadingSeries=!1,this._recorderUnavailable=!1,this._error=null,this._hoverIdx=null,this._liveTick=0}static{this.styles=[at,Z`
      ha-card {
        padding: 12px 14px 14px;
        color: var(--primary-text-color);
      }
      .cc-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        margin-bottom: 10px;
      }
      .cc-title {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        font-size: var(--kc-card-title-size, 1rem);
        font-weight: 600;
        color: var(--primary-text-color);
      }
      .cc-title ha-icon {
        --mdc-icon-size: 20px;
        color: var(--primary-color, #03a9f4);
      }
      .cc-tabs {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(92px, 1fr));
        gap: 6px;
        margin-bottom: 10px;
      }
      .cc-tab {
        appearance: none;
        display: flex;
        flex-direction: column;
        align-items: flex-start;
        gap: 2px;
        padding: 7px 10px;
        border-radius: var(--kc-radius-m, 10px);
        border: 1px solid var(--kc-divider, rgba(127, 127, 127, 0.24));
        background: var(--kc-surface-subtle, rgba(127, 127, 127, 0.08));
        color: var(--primary-text-color);
        font-family: inherit;
        cursor: pointer;
        text-align: left;
        transition: border-color 0.15s ease, background-color 0.15s ease;
      }
      .cc-tab:hover {
        background: var(--kc-hover-bg);
      }
      .cc-tab.is-active {
        border-color: var(--cc-accent, var(--primary-color, #03a9f4));
        background: color-mix(
          in srgb,
          var(--cc-accent, var(--primary-color, #03a9f4)) 12%,
          transparent
        );
      }
      .cc-tab-top {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        font-size: var(--kc-font-xs, 0.78rem);
        font-weight: 600;
        color: var(--secondary-text-color);
        line-height: 1.2;
      }
      .cc-tab.is-active .cc-tab-top {
        color: var(--primary-text-color);
      }
      .cc-tab-val {
        font-size: var(--kc-font-m, 0.875rem);
        font-weight: 700;
        font-variant-numeric: tabular-nums;
        color: var(--primary-text-color);
        line-height: 1.25;
      }
      .cc-status-dot {
        width: 7px;
        height: 7px;
        border-radius: 50%;
        display: inline-block;
        flex-shrink: 0;
        background: var(--secondary-text-color);
      }
      .cc-status-dot.is-in_range {
        background: #22c55e;
      }
      .cc-status-dot.is-above {
        background: #f59e0b;
      }
      .cc-status-dot.is-below {
        background: #3b82f6;
      }
      .cc-toolbar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        flex-wrap: wrap;
        gap: 6px 10px;
        margin-bottom: 8px;
      }
      .cc-target-summary {
        font-size: var(--kc-font-xs, 0.78rem);
        color: var(--secondary-text-color);
        font-variant-numeric: tabular-nums;
        line-height: 1.3;
      }
      .cc-ranges {
        display: inline-flex;
        align-items: center;
        gap: 3px;
        padding: 2px;
        border-radius: var(--kc-radius-pill, 999px);
        background: var(--kc-surface-subtle, rgba(127, 127, 127, 0.08));
        border: 1px solid var(--kc-divider, rgba(127, 127, 127, 0.2));
      }
      .cc-range-btn {
        appearance: none;
        border: none;
        background: transparent;
        color: var(--secondary-text-color);
        font-family: inherit;
        font-size: var(--kc-font-xs, 0.78rem);
        font-weight: 600;
        padding: 3px 9px;
        min-height: 26px;
        border-radius: var(--kc-radius-pill, 999px);
        cursor: pointer;
        transition: background-color 0.14s ease, color 0.14s ease;
      }
      .cc-range-btn:hover {
        color: var(--primary-text-color);
      }
      .cc-range-btn.is-active {
        background: var(--primary-color, #03a9f4);
        color: #fff;
      }
      .cc-chart-shell {
        display: grid;
        grid-template-columns: 42px 1fr;
        grid-template-rows: 168px auto;
        column-gap: 6px;
        row-gap: 4px;
        align-items: stretch;
      }
      .cc-y-axis {
        position: relative;
        height: 168px;
        user-select: none;
      }
      .cc-y-tick {
        position: absolute;
        right: 0;
        transform: translateY(-50%);
        font-size: var(--kc-font-xs, 0.78rem);
        color: var(--secondary-text-color);
        font-variant-numeric: tabular-nums;
        line-height: 1;
        white-space: nowrap;
      }
      .cc-plot-wrap {
        position: relative;
        height: 168px;
        border-radius: var(--kc-radius-s, 6px);
        overflow: visible;
        touch-action: pan-y;
        cursor: crosshair;
      }
      .cc-plot-svg {
        display: block;
        width: 100%;
        height: 100%;
        border-radius: var(--kc-radius-s, 6px);
        background: color-mix(
          in srgb,
          var(--secondary-background-color, rgba(127, 127, 127, 0.08)) 65%,
          transparent
        );
        border: 1px solid var(--kc-divider, rgba(127, 127, 127, 0.2));
        box-sizing: border-box;
      }
      .cc-x-axis {
        grid-column: 2;
        display: flex;
        justify-content: space-between;
        align-items: center;
        font-size: var(--kc-font-xs, 0.78rem);
        color: var(--secondary-text-color);
        font-variant-numeric: tabular-nums;
        user-select: none;
        padding: 0 2px;
      }
      .cc-dot-marker {
        position: absolute;
        width: 9px;
        height: 9px;
        border-radius: 50%;
        background: var(--cc-accent, #0ea5e9);
        border: 2px solid var(--ha-card-background, var(--card-background-color, #fff));
        box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.25);
        transform: translate(-50%, -50%);
        pointer-events: none;
        z-index: 3;
      }
      .cc-dot-marker.is-live {
        width: 7px;
        height: 7px;
        border-width: 1.5px;
      }
      .cc-tooltip {
        position: absolute;
        top: 6px;
        z-index: 5;
        pointer-events: none;
        min-width: 132px;
        max-width: 196px;
        padding: 7px 9px;
        border-radius: var(--kc-radius-s, 6px);
        background: var(--ha-card-background, var(--card-background-color, #1c1c1c));
        border: 1px solid var(--kc-border-strong, rgba(127, 127, 127, 0.4));
        box-shadow: 0 4px 14px rgba(0, 0, 0, 0.24);
        font-size: var(--kc-font-xs, 0.78rem);
        line-height: 1.35;
        color: var(--primary-text-color);
      }
      .cc-tt-time {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        color: var(--secondary-text-color);
        font-variant-numeric: tabular-nums;
        margin-bottom: 2px;
      }
      .cc-tt-val {
        font-size: var(--kc-font-m, 0.875rem);
        font-weight: 700;
        font-variant-numeric: tabular-nums;
      }
      .cc-tt-meta {
        color: var(--secondary-text-color);
        font-variant-numeric: tabular-nums;
      }
      .cc-legend {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 6px 14px;
        margin-top: 8px;
        font-size: var(--kc-font-xs, 0.78rem);
        color: var(--secondary-text-color);
      }
      .cc-leg-item {
        display: inline-flex;
        align-items: center;
        gap: 5px;
      }
      .cc-swatch {
        width: 11px;
        height: 11px;
        border-radius: 3px;
        display: inline-block;
        flex-shrink: 0;
      }
      .cc-swatch.is-band {
        background: rgba(34, 197, 94, 0.24);
        border: 1px solid rgba(34, 197, 94, 0.65);
      }
      .cc-swatch.is-dark {
        background: rgba(99, 102, 241, 0.18);
        border: 1px solid rgba(99, 102, 241, 0.45);
      }
      .cc-swatch.is-minmax {
        background: color-mix(
          in srgb,
          var(--cc-accent, #0ea5e9) 24%,
          transparent
        );
        border: 1px solid
          color-mix(in srgb, var(--cc-accent, #0ea5e9) 55%, transparent);
      }
      .cc-swatch.is-ceil {
        width: 14px;
        height: 0;
        border-radius: 0;
        border-top: 2px dashed rgba(239, 68, 68, 0.85);
      }
      .cc-empty-box {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 14px 12px;
        border-radius: var(--kc-radius-m, 10px);
        background: var(--kc-surface-subtle, rgba(127, 127, 127, 0.08));
        border: 1px dashed var(--kc-divider, rgba(127, 127, 127, 0.3));
        font-size: var(--kc-font-s, 0.8125rem);
        color: var(--secondary-text-color);
        line-height: 1.4;
      }
      .cc-empty-box ha-icon {
        --mdc-icon-size: 18px;
        flex-shrink: 0;
      }
      .cc-error {
        font-size: var(--kc-font-s, 0.8125rem);
        color: var(--error-color, #d9534f);
        margin-top: 6px;
      }
    `]}static{this.properties={_config:{state:!0},_meta:{state:!0},_metric:{state:!0},_range:{state:!0},_series:{state:!0},_windowStartMs:{state:!0},_windowEndMs:{state:!0},_loadingMeta:{state:!0},_loadingSeries:{state:!0},_recorderUnavailable:{state:!0},_error:{state:!0},_hoverIdx:{state:!0},_liveTick:{state:!0}}}static getStubConfig(){return{type:"custom:kraut-control-climate-chart-card",default_metric:"vpd",default_range:"24h",show_header:!0}}connectedCallback(){if(super.connectedCallback(),this._timerId===null){this._timerId=setInterval(()=>{this._meta?.found&&this._fetchSeries(!0)},Yi);let t=this._timerId;typeof t?.unref=="function"&&t.unref()}}disconnectedCallback(){super.disconnectedCallback(),this._timerId!==null&&(clearInterval(this._timerId),this._timerId=null)}setConfig(t){this._config=t||{},(this._config.default_metric==="vpd"||this._config.default_metric==="temp"||this._config.default_metric==="rh")&&(this._metric=this._config.default_metric,this._metricChosenByUser=!1),(this._config.default_range==="6h"||this._config.default_range==="24h"||this._config.default_range==="7d")&&(this._range=this._config.default_range),this._lastMetaKey="",this._lastSeriesKey="",this._retryAfterMs=0,this._hoverIdx=null,this._hass&&this._maybeRefreshMeta()}set hass(t){if(this._hass=t,!t)return;let e=this._computeLiveKey();e!==this._lastLiveKey&&(this._lastLiveKey=e,this._liveTick+=1),this._maybeRefreshMeta()}get hass(){return this._hass}getCardSize(){return 4}getGridOptions(){return{columns:12,rows:"auto"}}_resolvedLang(){return this._config.language||this._hass?.locale?.language||this._hass?.language||"en"}_lbl(t,e){return this._meta?.labels?.[t]??e}_computeMetaKey(){let t=this._resolvedLang(),e=this._config.growbox||"",r=this._config.entity||"",a=this._hass?.states,n=this._meta?.entities?.phase||"",o=this._meta?.entities?.status||r,l=n&&a?a[n]?.state??"":"",c=o&&a?String(a[o]?.attributes?.is_lights_on??""):"";return`${t}|${e}|${r}|${l}|${c}`}_computeLiveKey(){let t=this._hass?.states,e=this._meta?.entities;if(!t||!e)return"";let r=e.vpd?t[e.vpd]?.state??"":"",a=e.temp?t[e.temp]?.state??"":"",n=e.rh?t[e.rh]?.state??"":"";return`${r}|${a}|${n}`}_availableMetrics(){let t=this._meta?.entities,e=[];return t?.vpd&&e.push("vpd"),t?.temp&&e.push("temp"),t?.rh&&e.push("rh"),e}_liveValueFor(t){let e=this._meta?.entities?.[t];if(e&&this._hass?.states?.[e]){let a=Ft(this._hass.states[e]?.state);if(a!==null)return a}let r=this._meta?.live;return r?t==="vpd"?r.vpd_kpa??null:t==="temp"?r.temp_c??null:r.rh_pct??null:null}async _maybeRefreshMeta(){if(!this._hass||typeof this._hass.callWS!="function")return;let t=this._computeMetaKey();if(t===this._lastMetaKey&&(this._meta!==null||this._loadingMeta||Date.now()<this._retryAfterMs))return;this._lastMetaKey=t;let e=++this._metaSeq;this._loadingMeta=!0,this._error=null;try{let r={type:"kraut_control/climate_targets",language:this._resolvedLang()};this._config.growbox&&(r.growbox=this._config.growbox),this._config.entity&&(r.entity_id=this._config.entity);let a=await this._hass.callWS(r);if(e!==this._metaSeq)return;if(this._meta=a,this._retryAfterMs=0,this._lastMetaKey=this._computeMetaKey(),this._lastLiveKey=this._computeLiveKey(),a.found){let n=this._availableMetrics();n.length>0&&!n.includes(this._metric)?this._metric=n[0]:!this._metricChosenByUser&&!this._config.default_metric&&this._metric==="vpd"&&!a.targets?.vpd_kpa&&n.includes("temp")&&(this._metric="temp"),await this._fetchSeries(!1)}}catch(r){if(e!==this._metaSeq)return;this._error=W(r),this._retryAfterMs=Date.now()+15e3}finally{e===this._metaSeq&&(this._loadingMeta=!1)}}async _fetchSeries(t){if(!this._hass||typeof this._hass.callWS!="function"||!this._meta?.found)return;let e=this._meta.entities?.[this._metric];if(!e){this._series=[];return}let r=`${e}|${this._range}`;if(!t&&r===this._lastSeriesKey&&this._series.length>0)return;this._lastSeriesKey=r;let a=++this._seriesSeq;this._loadingSeries=!0,this._recorderUnavailable=!1,this._error=null,this._hoverIdx=null;let n=this._meta.server_now_utc?Yt(this._meta.server_now_utc)??Date.now():Date.now(),o=Math.max(n,Date.now()),l=o-Ji[this._range]*36e5;this._windowStartMs=l,this._windowEndMs=o;try{let c;if(this._range==="7d"){let u=await this._hass.callWS({type:"recorder/statistics_during_period",start_time:new Date(l).toISOString(),end_time:new Date(o).toISOString(),statistic_ids:[e],period:"hour",types:["mean","min","max","state"]});if(a!==this._seriesSeq)return;c=Xi(u,e)}else{let u=await this._hass.callWS({type:"history/history_during_period",start_time:new Date(l).toISOString(),end_time:new Date(o).toISOString(),entity_ids:[e],minimal_response:!0,no_attributes:!0,significant_changes_only:!1});if(a!==this._seriesSeq)return;c=ta(Qi(u,e),Cr)}this._series=c}catch(c){if(a!==this._seriesSeq)return;this._series=[],la(c)?this._recorderUnavailable=!0:this._error=W(c)}finally{a===this._seriesSeq&&(this._loadingSeries=!1)}}_selectMetric(t){this._metric!==t&&(this._metric=t,this._metricChosenByUser=!0,this._hoverIdx=null,this._fetchSeries(!1))}_selectRange(t){this._range!==t&&(this._range=t,this._hoverIdx=null,this._fetchSeries(!1))}_effectiveSeries(){let t=[...this._series],e=this._liveValueFor(this._metric);if(e!==null&&t.length>0){let r=t[t.length-1],a=Math.max(this._windowEndMs,r.t);a-r.t>15e3&&t.push({t:a,v:e})}return t}_handlePointer(t,e){if(e.length===0)return;let r=t.currentTarget;if(!r)return;let a=r.getBoundingClientRect();if(a.width<=0)return;let n=Math.max(0,Math.min(1,(t.clientX-a.left)/a.width)),o=this._windowStartMs+n*(this._windowEndMs-this._windowStartMs);this._hoverIdx=na(e,o)}_handlePlotKeydown(t,e){if(e.length!==0){if(t.key==="Escape"){this._hoverIdx=null;return}t.key==="ArrowLeft"?(t.preventDefault(),this._hoverIdx=this._hoverIdx===null?e.length-1:Math.max(0,this._hoverIdx-1)):t.key==="ArrowRight"&&(t.preventDefault(),this._hoverIdx=this._hoverIdx===null?0:Math.min(e.length-1,this._hoverIdx+1))}}_renderTargetSummary(t){let e=this._meta?.targets;if(!e)return"";let r=this._lbl("target_prefix","Target");if(this._metric==="vpd")return e.vpd_kpa?`${r}: ${Zt(e.vpd_kpa,"vpd",t)}`:"";if(this._metric==="rh")return`${r}: ${Zt(e.rh_pct,"rh",t)}`;let a=this._lbl("day_short","Day"),n=this._lbl("night_short","Night"),o=Zt(e.day_temp_c,"temp",t),l=Zt(e.night_temp_c,"temp",t);return o===l?`${r}: ${o}`:`${a} ${o} \xB7 ${n} ${l}`}_renderChart(t){let e=this._meta,r=this._effectiveSeries(),a=Sr[this._metric];if(this._recorderUnavailable)return p`
        <div class="cc-empty-box" data-state="recorder-unavailable">
          <ha-icon icon="mdi:database-off-outline"></ha-icon>
          <span>
            ${this._lbl("recorder_unavailable","History unavailable \u2014 enable the Home Assistant Recorder integration to display climate charts.")}
          </span>
        </div>
      `;if(this._loadingSeries&&r.length===0)return p`
        <div class="cc-empty-box" data-state="loading">
          <ha-icon icon="mdi:chart-line"></ha-icon>
          <span>${this._lbl("loading","Loading climate history\u2026")}</span>
        </div>
      `;if(r.length===0)return p`
        <div class="cc-empty-box" data-state="empty">
          <ha-icon icon="mdi:chart-timeline-variant"></ha-icon>
          <span>
            ${this._lbl("no_history","No history data yet \u2014 waiting for Recorder samples.")}
          </span>
        </div>
      `;let n=this._windowStartMs,o=Math.max(this._windowEndMs,r[r.length-1].t),l=Math.max(1,o-n),c=sa(this._metric,r,e.targets),u=Math.max(1e-4,c.max-c.min),d=w=>Math.max(0,Math.min(ft,(w-n)/l*ft)),h=w=>Math.max(0,Math.min(pt,pt-(w-c.min)/u*pt)),g=ea(n,o,e),b=ra(n,o,g),f=[],y=e.targets;if(y)if(this._metric==="temp")for(let w of b){let z=w.isDark?y.night_temp_c:y.day_temp_c,G=d(w.startMs),et=d(w.endMs),I=h(z[1]),Q=h(z[0]);et>G&&Q>I&&f.push({x:G,w:et-G,yTop:I,h:Q-I,isNight:w.isDark})}else{let w=this._metric==="vpd"?y.vpd_kpa:y.rh_pct;if(w){let z=h(w[1]),G=h(w[0]);G>z&&f.push({x:0,w:ft,yTop:z,h:G-z,isNight:!1})}}let L=r.map((w,z)=>`${z===0?"M":"L"}${d(w.t).toFixed(1)},${h(w.v).toFixed(1)}`).join(" "),S=d(r[0].t).toFixed(1),R=r[r.length-1],$=d(R.t),C=h(R.v),j=$.toFixed(1),A=`${L} L${j},${pt} L${S},${pt} Z`,F=this._range==="7d"&&r.some(w=>w.min!==void 0&&w.max!==void 0),T="";if(F){let w=r.map((G,et)=>`${et===0?"M":"L"}${d(G.t).toFixed(1)},${h(G.max??G.v).toFixed(1)}`),z=[...r].reverse().map(G=>`L${d(G.t).toFixed(1)},${h(G.min??G.v).toFixed(1)}`);T=`${w.join(" ")} ${z.join(" ")} Z`}let U=this._metric==="rh"&&y?y.hard_max_rh_pct:null,V=U!==null&&U>=c.min&&U<=c.max?h(U):null,H=this._hoverIdx!==null&&this._hoverIdx>=0&&this._hoverIdx<r.length?r[this._hoverIdx]:null,_=H?d(H.t):0,M=H?h(H.v):0,v=H?ia(H.t,g):!1,E=y?this._metric==="vpd"?y.vpd_kpa:this._metric==="rh"?y.rh_pct:v?y.night_temp_c:y.day_temp_c:null,O=_>ft*.55,N=[],k=5;for(let w=0;w<k;w++){let z=n+l*w/(k-1);N.push(ca(z,this._range,t))}let D=this._metric==="vpd"?1:0,K=`cc-area-${this._metric}`,B=this._metric==="temp"&&y&&(y.day_temp_c[0]!==y.night_temp_c[0]||y.day_temp_c[1]!==y.night_temp_c[1]);return p`
      <div class="cc-chart-shell" style="--cc-accent:${a}">
        <div class="cc-y-axis" aria-hidden="true">
          ${c.ticks.map(w=>{let z=(c.max-w)/u*100;return p`
              <span class="cc-y-tick" style="top:${z.toFixed(1)}%">
                ${ut(w,t,D)}
              </span>
            `})}
        </div>

        <div
          class="cc-plot-wrap"
          tabindex="0"
          role="img"
          aria-label="${this._lbl(`tab_${this._metric}`,this._metric)} (${this._range})"
          @pointermove=${w=>this._handlePointer(w,r)}
          @pointerdown=${w=>this._handlePointer(w,r)}
          @pointerleave=${()=>{this._hoverIdx=null}}
          @pointercancel=${()=>{this._hoverIdx=null}}
          @keydown=${w=>this._handlePlotKeydown(w,r)}
        >
          <svg
            class="cc-plot-svg"
            viewBox="0 0 ${ft} ${pt}"
            preserveAspectRatio="none"
          >
            <defs>
              <linearGradient id=${K} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color=${a} stop-opacity="0.24" />
                <stop offset="100%" stop-color=${a} stop-opacity="0.01" />
              </linearGradient>
            </defs>

            ${g.map(w=>{let z=d(w.startMs),G=d(w.endMs);return X`
                <rect
                  class="cc-dark-band"
                  x=${z.toFixed(1)}
                  y="0"
                  width=${Math.max(0,G-z).toFixed(1)}
                  height=${pt}
                  fill="rgba(99, 102, 241, 0.11)"
                />
              `})}

            ${c.ticks.map(w=>{let z=h(w);return X`
                <line
                  x1="0"
                  y1=${z.toFixed(1)}
                  x2=${ft}
                  y2=${z.toFixed(1)}
                  stroke="rgba(127, 127, 127, 0.22)"
                  stroke-width="1"
                  vector-effect="non-scaling-stroke"
                />
              `})}

            ${f.map(w=>X`
                <rect
                  class="cc-target-band ${w.isNight?"is-night":"is-day"}"
                  x=${w.x.toFixed(1)}
                  y=${w.yTop.toFixed(1)}
                  width=${w.w.toFixed(1)}
                  height=${w.h.toFixed(1)}
                  fill="rgba(34, 197, 94, 0.17)"
                />
                <line
                  x1=${w.x.toFixed(1)}
                  y1=${w.yTop.toFixed(1)}
                  x2=${(w.x+w.w).toFixed(1)}
                  y2=${w.yTop.toFixed(1)}
                  stroke="rgba(34, 197, 94, 0.55)"
                  stroke-width="1"
                  vector-effect="non-scaling-stroke"
                />
                <line
                  x1=${w.x.toFixed(1)}
                  y1=${(w.yTop+w.h).toFixed(1)}
                  x2=${(w.x+w.w).toFixed(1)}
                  y2=${(w.yTop+w.h).toFixed(1)}
                  stroke="rgba(34, 197, 94, 0.55)"
                  stroke-width="1"
                  vector-effect="non-scaling-stroke"
                />
              `)}

            ${V!==null?X`
                  <line
                    class="cc-hard-max-line"
                    x1="0"
                    y1=${V.toFixed(1)}
                    x2=${ft}
                    y2=${V.toFixed(1)}
                    stroke="rgba(239, 68, 68, 0.85)"
                    stroke-width="1.5"
                    stroke-dasharray="5 4"
                    vector-effect="non-scaling-stroke"
                  />
                `:m}

            ${T?X`
                  <path
                    class="cc-minmax-area"
                    d=${T}
                    fill=${a}
                    fill-opacity="0.18"
                  />
                `:m}

            <path class="cc-area" d=${A} fill="url(#${K})" />
            <path
              class="cc-line"
              d=${L}
              fill="none"
              stroke=${a}
              stroke-width="2"
              stroke-linejoin="round"
              stroke-linecap="round"
              vector-effect="non-scaling-stroke"
            />

            ${H?X`
                  <line
                    class="cc-crosshair"
                    x1=${_.toFixed(1)}
                    y1="0"
                    x2=${_.toFixed(1)}
                    y2=${pt}
                    stroke="var(--primary-text-color)"
                    stroke-opacity="0.45"
                    stroke-width="1"
                    stroke-dasharray="3 3"
                    vector-effect="non-scaling-stroke"
                  />
                `:m}
          </svg>

          ${H?p`
                <span
                  class="cc-dot-marker is-hover"
                  style="left:${(_/ft*100).toFixed(2)}%;top:${(M/pt*100).toFixed(2)}%;"
                  aria-hidden="true"
                ></span>
                <div
                  class="cc-tooltip"
                  style=${O?"left: 8px;":"right: 8px;"}
                >
                  <div class="cc-tt-time">
                    <span>${da(H.t,this._range,t)}</span>
                    <span>
                      ${v?`\u263E ${this._lbl("tooltip_night","Night")}`:`\u2600 ${this._lbl("tooltip_day","Day")}`}
                    </span>
                  </div>
                  <div class="cc-tt-val">
                    ${se(H.v,this._metric,t)}
                  </div>
                  ${H.min!==void 0&&H.max!==void 0?p`
                        <div class="cc-tt-meta">
                          ${this._lbl("tooltip_min_max","Range")}:
                          ${se(H.min,this._metric,t)} –
                          ${se(H.max,this._metric,t)}
                        </div>
                      `:m}
                  ${E?p`
                        <div class="cc-tt-meta">
                          ${this._lbl("tooltip_target","Target")}:
                          ${Zt(E,this._metric,t)}
                        </div>
                      `:m}
                </div>
              `:p`
                <span
                  class="cc-dot-marker is-live"
                  style="left:${($/ft*100).toFixed(2)}%;top:${(C/pt*100).toFixed(2)}%;"
                  aria-hidden="true"
                ></span>
              `}
        </div>

        <div class="cc-x-axis" aria-hidden="true">
          ${N.map(w=>p`<span>${w}</span>`)}
        </div>
      </div>

      <div class="cc-legend" style="--cc-accent:${a}">
        ${f.length>0?p`
              <span class="cc-leg-item">
                <span class="cc-swatch is-band"></span>
                <span>
                  ${B?this._lbl("legend_day_night_band","Current target band (day / night)"):this._lbl("legend_target_band","Current target band")}
                </span>
              </span>
            `:m}
        ${g.length>0?p`
              <span class="cc-leg-item">
                <span class="cc-swatch is-dark"></span>
                <span>${this._lbl("legend_dark_period","Dark period")}</span>
              </span>
            `:m}
        ${V!==null?p`
              <span class="cc-leg-item">
                <span class="cc-swatch is-ceil"></span>
                <span>
                  ${y?.akf_cap_active?this._lbl("legend_akf_max_rh","Mold / AKF ceiling"):this._lbl("legend_hard_max_rh","Mold ceiling")}
                </span>
              </span>
            `:m}
        ${F?p`
              <span class="cc-leg-item">
                <span class="cc-swatch is-minmax"></span>
                <span>${this._lbl("legend_min_max","Min\u2013Max range")}</span>
              </span>
            `:m}
      </div>
    `}render(){this._liveTick;let t=this._config.show_header!==!1,e=this._meta?.language||this._resolvedLang();if(!this._meta)return this._error?p`
          <ha-card>
            <div class="cc-error">${this._error}</div>
          </ha-card>
        `:p`
        <ha-card>
          <div class="cc-empty-box">
            <ha-icon icon="mdi:chart-line"></ha-icon>
            <span>${this._lbl("loading","Loading climate history\u2026")}</span>
          </div>
        </ha-card>
      `;if(!this._meta.found)return p`
        <ha-card>
          <div class="cc-empty-box">
            <ha-icon icon="mdi:information-outline"></ha-icon>
            <span>${this._meta.empty_message||"No growbox found."}</span>
          </div>
        </ha-card>
      `;let r=this._availableMetrics();if(r.length===0)return p`
        <ha-card>
          <div class="cc-empty-box">
            <ha-icon icon="mdi:thermometer-off"></ha-icon>
            <span>
              ${this._lbl("no_sensors","No canopy climate sensors configured.")}
            </span>
          </div>
        </ha-card>
      `;let a=this._meta.photoperiod?.is_lights_on??!0,n=this._renderTargetSummary(e);return p`
      <ha-card>
        ${t?p`
              <div class="cc-head">
                <span class="cc-title">
                  <ha-icon icon="mdi:chart-bell-curve-cumulative"></ha-icon>
                  <span>${this._lbl("heading","Climate history")}</span>
                </span>
              </div>
            `:m}

        <div class="cc-tabs" role="tablist">
          ${r.map(o=>{let l=this._liveValueFor(o),c=oa(l,o,this._meta?.targets,a),u=this._metric===o,d=this._lbl(`tab_${o}`,o==="vpd"?"Leaf VPD":o==="temp"?"Temp":"RH");return p`
              <button
                type="button"
                role="tab"
                class="cc-tab ${u?"is-active":""}"
                style="--cc-accent:${Sr[o]}"
                aria-selected=${u?"true":"false"}
                data-metric=${o}
                @click=${()=>this._selectMetric(o)}
              >
                <span class="cc-tab-top">
                  <span
                    class="cc-status-dot is-${c}"
                    title=${this._lbl(`status_${c}`,"")}
                  ></span>
                  <span>${d}</span>
                </span>
                <span class="cc-tab-val">
                  ${se(l,o,e)}
                </span>
              </button>
            `})}
        </div>

        <div class="cc-toolbar">
          <span class="cc-target-summary">${n}</span>
          <div class="cc-ranges" role="group">
            ${["6h","24h","7d"].map(o=>{let l=this._range===o;return p`
                <button
                  type="button"
                  class="cc-range-btn ${l?"is-active":""}"
                  aria-pressed=${l?"true":"false"}
                  data-range=${o}
                  @click=${()=>this._selectRange(o)}
                >
                  ${this._lbl(`range_${o}`,o)}
                </button>
              `})}
          </div>
        </div>

        ${this._renderChart(e)}
        ${this._error?p`<div class="cc-error">${this._error}</div>`:m}
      </ha-card>
    `}};J("kraut-control-climate-chart-card",De);it({type:"kraut-control-climate-chart-card",name:"KrautControl Climate History",description:"Interactive Leaf VPD, Temperature, and Humidity trend chart with green target bands and dark-period shading.",preview:!1,documentationURL:"https://github.com/hahn-andreas/kraut-control/blob/main/docs/DASHBOARD.md"});var Mr=[{phase:"seedling",names:{en:"Seedling / Clone",de:"S\xE4mling / Steckling"},photoperiod_h:18,autoflower_h:18,day_temp_c:[24,25],night_temp_c:[21.5,22.5],target_rh_pct:[65,68],unclipped_rh_pct:[65,72],akf_rh_cap_active:!0,hard_max_rh_pct:68,leaf_vpd_kpa:[.4,.8],dli_mol_m2_d:[12,18],ppfd_18h:[185,278],ppfd_auto:[185,278],ppfd_12h:null,dew_point_spread_c:2.5,default_light_pct:35},{phase:"early_veg",names:{en:"Early Veg",de:"Fr\xFChe Vegi"},photoperiod_h:18,day_temp_c:[24.5,25.5],night_temp_c:[21,22],target_rh_pct:[60,65],hard_max_rh_pct:68,leaf_vpd_kpa:[.8,1],dli_mol_m2_d:[20,30],ppfd_18h:[309,463],ppfd_12h:null,dew_point_spread_c:2.5,default_light_pct:55},{phase:"late_veg",names:{en:"Late Veg",de:"Sp\xE4te Vegi"},photoperiod_h:18,day_temp_c:[24.5,25.5],night_temp_c:[20.5,21.5],target_rh_pct:[55,60],hard_max_rh_pct:65,leaf_vpd_kpa:[.9,1.2],dli_mol_m2_d:[30,40],ppfd_18h:[463,617],ppfd_12h:null,dew_point_spread_c:2.5,default_light_pct:75},{phase:"stretch",names:{en:"Stretch / Transition",de:"Stretch / \xDCbergang"},photoperiod_h:12,day_temp_c:[24,25],night_temp_c:[22,23],target_rh_pct:[52,58],hard_max_rh_pct:62,leaf_vpd_kpa:[1,1.3],dli_mol_m2_d:[35,45],ppfd_18h:[540,694],ppfd_12h:[810,1042],dew_point_spread_c:3,default_light_pct:85},{phase:"early_flower",names:{en:"Early / Mid Flower",de:"Fr\xFChe / Mittlere Bl\xFCte"},photoperiod_h:12,day_temp_c:[24,25],night_temp_c:[20,21],target_rh_pct:[48,52],hard_max_rh_pct:58,leaf_vpd_kpa:[1.2,1.4],dli_mol_m2_d:[40,50],ppfd_18h:[617,772],ppfd_12h:[926,1157],dew_point_spread_c:3,default_light_pct:100},{phase:"late_flower",names:{en:"Late Flower / Ripening",de:"Sp\xE4te Bl\xFCte / Reife"},photoperiod_h:12,day_temp_c:[22,24],night_temp_c:[18,20],target_rh_pct:[42,48],hard_max_rh_pct:52,leaf_vpd_kpa:[1.3,1.6],dli_mol_m2_d:[35,45],ppfd_18h:[540,694],ppfd_12h:[810,1042],dew_point_spread_c:3.5,default_light_pct:95},{phase:"drying",names:{en:"Drying (60/60)",de:"Trocknung (60/60)"},photoperiod_h:0,day_temp_c:[18,20],night_temp_c:[18,20],target_rh_pct:[55,60],hard_max_rh_pct:62,leaf_vpd_kpa:[.75,1.05],dli_mol_m2_d:null,ppfd_18h:null,ppfd_12h:null,dew_point_spread_c:3,default_light_pct:0},{phase:"curing",names:{en:"Curing / Standby",de:"Curing / Standby"},photoperiod_h:0,day_temp_c:[17,21],night_temp_c:[17,21],target_rh_pct:[58,62],hard_max_rh_pct:64,leaf_vpd_kpa:null,dli_mol_m2_d:null,ppfd_18h:null,ppfd_12h:null,dew_point_spread_c:3,default_light_pct:0}],Tr=[{substrate:"standard_soil",names:{en:"Standard Soil",de:"Standard-Erde"},veg_vwc_pct:[38,62],flower_vwc_pct:[32,58],pulse_seconds:20,soak_minutes:5,lights_on_delay_min:30,lights_off_cutoff_min:120,i18n:{en:{ph_range:"6.0\u20136.8",ec_veg:"0.8\u20131.5",ec_flower:"1.2\u20132.0"},de:{ph_range:"6,0\u20136,8",ec_veg:"0,8\u20131,5",ec_flower:"1,2\u20132,0"}}},{substrate:"living_soil",names:{en:"Living Soil",de:"Living Soil"},veg_vwc_pct:[48,60],flower_vwc_pct:[45,56],pulse_seconds:15,soak_minutes:8,lights_on_delay_min:30,lights_off_cutoff_min:150,i18n:{en:{ph_range:"6.2\u20136.8",ec_veg:"Water / Organic",ec_flower:"Water / Organic"},de:{ph_range:"6,2\u20136,8",ec_veg:"Wasser / Organisch",ec_flower:"Wasser / Organisch"}}},{substrate:"coco_rockwool",names:{en:"Coco / Rockwool",de:"Coco / Steinwolle"},veg_vwc_pct:[50,68],flower_vwc_pct:[35,62],pulse_seconds:12,soak_minutes:4,lights_on_delay_min:90,lights_off_cutoff_min:180,i18n:{en:{ph_range:"5.6\u20136.2",ec_veg:"1.0\u20131.8",ec_flower:"1.6\u20132.4"},de:{ph_range:"5,6\u20136,2",ec_veg:"1,0\u20131,8",ec_flower:"1,6\u20132,4"}}}],Lr={light_stress:"light_heat",foxtailing:"light_heat",ca_def:"nutrients_vpd",ph_fluct:"nutrients_vpd",fe_lock:"nutrients_vpd",mg_def:"nutrients_vpd",k_def:"nutrients_vpd",n_def:"nutrients_vpd",p_def:"nutrients_vpd",s_def:"nutrients_vpd",ec_burn:"nutrients_vpd",n_tox:"nutrients_vpd",botrytis:"mold",pm:"mold",damping_off:"mold",overwater:"roots",underwater:"roots",pythium:"roots",mites:"pests",broad_mites:"pests",thrips:"pests",aphids:"pests",whiteflies:"pests",gnats:"pests",wind_burn:"light_heat",hermie:"light_heat",hlvd:"roots"};function pa(s,i,t=1600){if(!Number.isFinite(s)||!Number.isFinite(i)||s<=0||i<=0)return{width:0,height:0};let e=Math.max(1,Math.round(t)),r=Math.max(s,i);if(r<=e)return{width:Math.round(s),height:Math.round(i)};let a=e/r;return{width:Math.max(1,Math.round(s*a)),height:Math.max(1,Math.round(i*a))}}function ua(s){let i=[];for(let e=0;e<s.length;e+=32768)i.push(String.fromCharCode(...s.subarray(e,e+32768)));return btoa(i.join(""))}async function ha(s){if(typeof FileReader<"u")return await new Promise((e,r)=>{let a=new FileReader;a.onload=()=>{typeof a.result=="string"?e(a.result):r(new Error("Could not read image file."))},a.onerror=()=>r(new Error("Could not read image file.")),a.readAsDataURL(s)});let i=await s.arrayBuffer();return`data:${s.type||"image/jpeg"};base64,${ua(new Uint8Array(i))}`}function Ar(s){let i=/^data:([^;]*);base64,(.*)$/i.exec(s);return i?{mimeType:(i[1]||"image/jpeg").toLowerCase(),base64:i[2]}:{mimeType:"image/jpeg",base64:""}}function ga(s){return new Promise((i,t)=>{let e=new Image;e.onload=()=>i(e),e.onerror=()=>t(new Error("Failed to decode image.")),e.src=s})}async function Rr(s,i=1600,t=.84){if(!s||s.size<=0)throw new Error("Image file is empty.");if(s.type&&!s.type.toLowerCase().startsWith("image/"))throw new Error(`Unsupported file type (${s.type}).`);let e=await ha(s),r=Ar(e);if(!r.base64)throw new Error("Image file could not be encoded.");if(typeof document<"u"&&typeof Image<"u")try{let a=await ga(e),n=a.naturalWidth||a.width,o=a.naturalHeight||a.height,l=pa(n,o,i);if(l.width>0&&l.height>0){let c=document.createElement("canvas");c.width=l.width,c.height=l.height;let u=c.getContext?.("2d");if(u){u.drawImage(a,0,0,l.width,l.height);let d=c.toDataURL("image/jpeg",t),h=Ar(d);if(h.base64&&h.mimeType==="image/jpeg")return{base64:h.base64,previewUrl:d,mimeType:"image/jpeg"}}}}catch{}if(s.size>2097152)throw new Error("Image exceeds the 2 MB upload limit.");return{base64:r.base64,previewUrl:e,mimeType:r.mimeType}}function ne(s){return .61094*Math.exp(17.625*s/(s+243.04))}function x(s,i=".",t=null){let e=Number(s);if(!Number.isFinite(e))return String(s??"");let r;if(t!==null)r=e.toFixed(t);else{let a=Math.round(e*10)/10;r=Number.isInteger(a)?String(a):a.toFixed(1)}return i&&i!=="."?r.replace(".",i):r}function Ie(s,i){return ne(s)*(i/100)*2166.74/(s+273.15)}function ma(s,i,t){let r=Ie(s,i)*(t+273.15)/2166.74,a=ne(t);return Math.min(100,Math.max(1,r/a*100))}function fa(s,i,t){if(s<=0||s<=i)return{tapL:t,roL:0,tapPct:100,roPct:0,noRoNeeded:!0};let e=Math.min(1,Math.max(0,i/s)),r=t*e,a=Math.max(0,t-r),n=Math.round(e*100);return{tapL:r,roL:a,tapPct:n,roPct:100-n,noRoNeeded:!1}}function Nt(s,i,t){let e=Math.min(100,Math.max(.1,i)),r=s+t,a=ne(s)*(e/100),n=Math.max(0,ne(r)-a),o=Math.log(e/100)+17.625*s/(243.04+s),l=243.04*o/(17.625-o),c=r-l;return{leafTempC:r,leafVpd:n,dewPointC:l,spreadC:c}}function tt(s,i,t){return!Array.isArray(i)||i.length<2||!Number.isFinite(s)?"badge-soft":s>=i[0]&&s<=i[1]?"badge-ok":s>=i[0]-t&&s<=i[1]+t?"badge-warn":"badge-danger"}function Er(s,i,t,e,r,a,n){if(!n||!Array.isArray(i)||i.length<2||!Number.isFinite(s))return null;let o=`${x(i[0],a,e)}\u2013${x(i[1],a,e)} ${t}`.trim();return s<i[0]?{text:r.calc_tent_low.replace("{tent}",n).replace("{band}",o),cls:"badge-warn"}:s>i[1]?{text:r.calc_tent_high.replace("{tent}",n).replace("{band}",o),cls:"badge-warn"}:{text:r.calc_tent_in.replace("{tent}",n).replace("{band}",o),cls:"badge-ok"}}function _a(s,i){return s<12?{cls:"badge-info",text:i.dli_bands.low}:s<=18?{cls:"badge-info",text:i.dli_bands.seedling}:s<=40?{cls:"badge-ok",text:i.dli_bands.veg}:s<=50?{cls:"badge-ok",text:i.dli_bands.flower}:{cls:"badge-warn",text:i.dli_bands.high}}function ba(s,i){return s<.4?{cls:"badge-danger",text:i.vpd_bands.low}:s<=.8?{cls:"badge-info",text:i.vpd_bands.seedling}:s<=1.2?{cls:"badge-ok",text:i.vpd_bands.veg}:s<=1.6?{cls:"badge-ok",text:i.vpd_bands.flower}:{cls:"badge-warn",text:i.vpd_bands.high}}function va(s,i){return s>=3?{cls:"badge-ok",text:i.mold_safe}:s>=2?{cls:"badge-warn",text:i.mold_watch}:{cls:"badge-danger",text:i.mold_risk}}function ya(s,i){return s>=75?{text:i.calc_night_risk,cls:"badge-danger"}:s>=62?{text:i.calc_night_watch,cls:"badge-warn"}:{text:i.calc_night_safe,cls:"badge-ok"}}function xa(s,i){return s>=1?{text:i.calc_intake_dry,cls:"badge-ok"}:s>.2?{text:i.calc_intake_marginal,cls:"badge-warn"}:{text:i.calc_intake_wet,cls:"badge-danger"}}function jr(s,i,t){let e=i.ui,r=i.decimal_sep||".",a=i.number_locale||"en-US",n=s.dliMode==="dli_to_ppfd",o=n?s.targetDli:s.ppfd*s.hours*3600/1e6,l=n?Math.round(s.targetDli*1e6/(s.hours*3600)):s.ppfd,c=Math.round(l/.0185),u=Nt(s.airTemp,s.rh,s.leafOffset),d=ma(s.airTemp,s.rh,s.nightTemp),h=Ie(s.airTemp,s.rh),g=Ie(s.roomTemp,s.roomRh),b=h-g,f=fa(s.tapEc,s.baseEc,s.mixLiters),y=f.noRoNeeded?e.calc_ro_none:e.calc_ro_ratio.replace("{tap}",String(f.tapPct)).replace("{ro}",String(f.roPct)).replace("{ec}",x(s.baseEc,r,2));return{sep:r,numLocale:a,isRev:n,dli:o,effPpfd:l,luxEst:c,luxStr:c.toLocaleString(a),dliState:_a(o,e),dliTentBadge:Er(o,t?.targets?.dli,"mol/m\xB2/d",0,e,r,t?.name),metrics:u,vpdState:ba(u.leafVpd,e),moldState:va(u.spreadC,e),vpdTentBadge:Er(u.leafVpd,t?.targets?.vpd_kpa,"kPa",2,e,r,t?.name),nightRh:d,tentAh:h,roomAh:g,deltaAh:b,nightState:ya(d,e),intakeState:xa(b,e),ppm500:Math.round(s.ecVal*500),ppm640:Math.round(s.ecVal*640),ppm700:Math.round(s.ecVal*700),mix:f,mixNote:y}}function P(s){return String(s??"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#39;")}function ot(s,i){if(!i||!s?.states)return null;let t=s.states[i];if(!t||t.state==="unavailable"||t.state==="unknown")return null;let e=Number(t.state);return Number.isFinite(e)?e:null}function Pr(s,i){if(!i||!s?.states)return null;let t=s.states[i];return!t||t.state==="unavailable"||t.state==="unknown"?null:t.state==="on"}function Dr(s,i){if(!s)return null;let t=s.entities||{},e=s.snapshot||{},r=ot(i,t.temp)??(Number.isFinite(e.air_temp_c)?Number(e.air_temp_c):null),a=ot(i,t.rh)??(Number.isFinite(e.rh_pct)?Number(e.rh_pct):null),n=ot(i,t.vpd),o=ot(i,t.dp_spread),l=Pr(i,t.condensation_risk),c=ot(i,t.dli),u=ot(i,t.ppfd)??(Number.isFinite(e.ppfd)?Number(e.ppfd):null),d=Pr(i,t.drying_eq),h=ot(i,t.room_temp)??(Number.isFinite(e.room_temp_c)?Number(e.room_temp_c):null),g=ot(i,t.room_rh)??(Number.isFinite(e.room_rh_pct)?Number(e.room_rh_pct):null),f=(t.status&&i?.states?i.states[t.status]:void 0)?.attributes?.is_lights_on,y=typeof f=="boolean"?f:typeof s.is_lights_on=="boolean"?s.is_lights_on:!0,L=y?Number.isFinite(s.day_leaf_offset_c)?Number(s.day_leaf_offset_c):-1.5:Number.isFinite(s.night_leaf_offset_c)?Number(s.night_leaf_offset_c):0,S=Number.isFinite(e.leaf_offset_c)?Number(e.leaf_offset_c):L,R=o!==null?o:r!==null&&a!==null&&a>0?Nt(r,a,S).spreadC:null,$=(Array.isArray(t.zones)?t.zones:[]).map(j=>({name:j.name,substrate:j.substrate,vwc:ot(i,j.vwc),ec:ot(i,j.ec),ph:ot(i,j.ph),waterTemp:ot(i,j.water_temp)})),C=(Array.isArray(t.jars)?t.jars:[]).map(j=>({name:j.name,rh:ot(i,j.rh),burpThreshold:j.burp_threshold??64}));return{temp:r,rh:a,vpd:n,dpSpread:R,condRisk:l,dli:c,ppfd:u,dryingEq:d,roomTemp:h,roomRh:g,isLightsOn:y,leafOffset:S,hoursOn:s.targets?.hours_on??e.hours_on??null,zones:$,jars:C,tentName:s.name}}function $a(s){return p`
    <div class="live-chip">
      <div class="live-chip-head">
        <span>${s.label}</span>
        <span class="badge ${s.cls}">${s.valStr}</span>
      </div>
      ${s.targetStr?p`<div class="hint">${s.targetStr}</div>`:m}
    </div>
  `}function Ir(s,i){return!Array.isArray(i)||i.length<2||!Number.isFinite(s)?"badge-soft":s>i[1]+5?"badge-danger":s>i[1]?"badge-warn":s>=i[0]?"badge-ok":"badge-soft"}function Fr(s,i,t,e){if(!s||!i)return m;let r=s.targets||{},a=[];if(i.dpSpread!==null){let n=r.dp_spread_c??2.5,o=i.dpSpread>=n?"badge-ok":i.dpSpread>=n-.8?"badge-warn":"badge-danger";a.push({label:t.calc_dp_spread,valStr:`${x(i.dpSpread,e,1)} \xB0C`,cls:o,title:`${t.live_target_prefix}: \u2265 ${x(n,e,1)} \xB0C`})}for(let n of i.zones){if(n.vwc!==null&&a.push({label:`${n.name} \xB7 VWC`,valStr:`${x(n.vwc,e,1)}%`,cls:"badge-soft",title:""}),n.ph!==null){let o=n.substrate==="coco_rockwool"?[5.6,6.2]:[6,6.8];a.push({label:`${n.name} \xB7 pH`,valStr:x(n.ph,e,2),cls:tt(n.ph,o,.3),title:`${t.live_target_prefix}: ${x(o[0],e,1)}\u2013${x(o[1],e,1)}`})}n.ec!==null&&a.push({label:`${n.name} \xB7 EC`,valStr:`${x(n.ec,e,2)} mS/cm`,cls:"badge-soft",title:""}),n.waterTemp!==null&&a.push({label:`${n.name} \xB7 H\u2082O`,valStr:`${x(n.waterTemp,e,1)} \xB0C`,cls:tt(n.waterTemp,[18,22],2),title:`${t.live_target_prefix}: 18\u201322 \xB0C`})}s.phase==="drying"&&i.dryingEq!==null&&a.push({label:"60/60",valStr:i.dryingEq?t.live_eq_ready:t.live_eq_pending,cls:i.dryingEq?"badge-ok":"badge-soft",title:""});for(let n of i.jars)if(n.rh!==null){let o=n.rh>=n.burpThreshold?"badge-danger":tt(n.rh,[58,62],2),l=n.rh>=n.burpThreshold?t.live_burp_due:t.live_jar_ok;a.push({label:n.name,valStr:`${x(n.rh,e,1)}%`,cls:o,title:l})}return a.length?p`
    <div class="targets-extra-live" data-live-slot="targets-extra">
      <span class="targets-extra-tent">${s.name}:</span>
      ${a.map(n=>p`
          <span class="targets-extra-item" title=${n.title}>
            <span class="targets-extra-label">${n.label}</span>
            <span class="badge ${n.cls}">${n.valStr}</span>
          </span>
        `)}
    </div>
  `:m}function Nr(s,i,t,e,r){if(!s||!i)return m;let a=Lr[t]||"light_heat",n=s.targets||{},o=i.isLightsOn===!1&&n.night_temp_c?n.night_temp_c:n.day_temp_c,l=[];if(a==="light_heat")i.temp!==null&&l.push({label:e.calc_air_temp.replace(" (\xB0C)",""),valStr:`${x(i.temp,r,1)} \xB0C`,targetStr:"",cls:tt(i.temp,o,1.5)}),i.vpd!==null&&l.push({label:e.col_vpd,valStr:`${x(i.vpd,r,2)} kPa`,targetStr:"",cls:tt(i.vpd,n.vpd_kpa,.2)}),i.ppfd!==null?l.push({label:e.col_ppfd,valStr:`${Math.round(i.ppfd)} \xB5mol`,targetStr:"",cls:tt(i.ppfd,n.ppfd,100)}):i.dli!==null&&l.push({label:e.col_dli,valStr:`${x(i.dli,r,1)} mol/m\xB2/d`,targetStr:"",cls:tt(i.dli,n.dli,5)});else if(a==="nutrients_vpd"){i.vpd!==null&&l.push({label:e.col_vpd,valStr:`${x(i.vpd,r,2)} kPa`,targetStr:"",cls:tt(i.vpd,n.vpd_kpa,.2)});for(let c of i.zones){if(c.ph!==null){let u=c.substrate==="coco_rockwool"?[5.6,6.2]:[6,6.8];l.push({label:`${c.name} \xB7 pH`,valStr:x(c.ph,r,2),targetStr:"",cls:tt(c.ph,u,.3)})}c.ec!==null&&l.push({label:`${c.name} \xB7 EC`,valStr:`${x(c.ec,r,2)} mS/cm`,targetStr:"",cls:"badge-soft"})}}else if(a==="mold"){if(i.rh!==null){let c=Number.isFinite(n.max_rh_pct)&&i.rh>Number(n.max_rh_pct)?"badge-danger":tt(i.rh,n.rh_pct,5);l.push({label:e.col_rh,valStr:`${x(i.rh,r,0)}%`,targetStr:"",cls:c})}if(i.dpSpread!==null){let c=n.dp_spread_c??2.5;l.push({label:e.calc_dp_spread,valStr:`${x(i.dpSpread,r,1)} \xB0C`,targetStr:"",cls:i.dpSpread>=c?"badge-ok":"badge-danger"})}i.condRisk!==null&&l.push({label:"Dew / Mold",valStr:i.condRisk?e.condensation_on:e.condensation_off,targetStr:"",cls:i.condRisk?"badge-danger":"badge-ok"})}else if(a==="roots"){for(let c of i.zones)c.vwc!==null&&l.push({label:`${c.name} \xB7 VWC`,valStr:`${x(c.vwc,r,1)}%`,targetStr:"",cls:"badge-soft"}),c.waterTemp!==null&&l.push({label:`${c.name} \xB7 H\u2082O`,valStr:`${x(c.waterTemp,r,1)} \xB0C`,targetStr:"",cls:tt(c.waterTemp,[18,22],2)});!l.length&&i.temp!==null&&l.push({label:e.calc_air_temp.replace(" (\xB0C)",""),valStr:`${x(i.temp,r,1)} \xB0C`,targetStr:"",cls:tt(i.temp,o,1.5)})}else a==="pests"&&(i.temp!==null&&l.push({label:e.calc_air_temp.replace(" (\xB0C)",""),valStr:`${x(i.temp,r,1)} \xB0C`,targetStr:"",cls:tt(i.temp,o,1.5)}),i.rh!==null&&l.push({label:e.col_rh,valStr:`${x(i.rh,r,0)}%`,targetStr:"",cls:tt(i.rh,n.rh_pct,5)}));return l.length?p`
    <div class="live-diag-box">
      <div class="hint" style="font-weight: 600; margin-bottom: 6px;">
        ⚡ ${e.live_diag_title.replace("{tent}",s.name)}
      </div>
      <div class="live-grid">${l.map($a)}</div>
    </div>
  `:m}var zr=Z`
  :host {
    display: block;
  }
  ha-card {
    padding: 16px;
    color: var(--primary-text-color);
    background: var(--ha-card-background, var(--card-background-color, #fff));
  }
  .header {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 12px;
    flex-wrap: wrap;
    margin-bottom: 12px;
  }
  .title {
    font-size: var(--kc-hero-title-size, 1.25rem);
    font-weight: 600;
    line-height: 1.25;
  }
  .subtitle {
    font-size: var(--kc-font-m, 0.875rem);
    color: var(--secondary-text-color);
    margin-top: 2px;
  }
  .lang-switch {
    display: inline-flex;
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.3));
    border-radius: 999px;
    overflow: hidden;
  }
  .lang-btn {
    border: 0;
    background: transparent;
    color: var(--secondary-text-color);
    padding: 6px 12px;
    min-height: 36px;
    font-size: var(--kc-font-s, 0.8125rem);
    font-weight: 600;
    cursor: pointer;
  }
  .lang-btn.active {
    background: var(--primary-color, #03a9f4);
    color: var(--text-primary-color, #fff);
  }
  button:focus-visible,
  select:focus-visible,
  input:focus-visible,
  a:focus-visible {
    outline: 2px solid var(--primary-color, #03a9f4);
    outline-offset: 2px;
  }
  .tab-bar {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
    border-bottom: 1px solid var(--divider-color, rgba(127, 127, 127, 0.25));
    padding-bottom: 10px;
    margin-bottom: 14px;
  }
  .tab-btn {
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.3));
    background: transparent;
    color: var(--primary-text-color);
    border-radius: 999px;
    padding: 8px 14px;
    min-height: 36px;
    font-size: var(--kc-font-m, 0.875rem);
    font-weight: 500;
    cursor: pointer;
    transition: background 0.15s ease, border-color 0.15s ease;
  }
  .tab-btn:hover:not(.active) {
    border-color: var(--primary-color, #03a9f4);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 8%, transparent);
  }
  .tab-btn.active {
    background: var(--primary-color, #03a9f4);
    border-color: var(--primary-color, #03a9f4);
    color: var(--text-primary-color, #fff);
  }
  .step-label {
    font-size: var(--kc-font-m, 0.875rem);
    font-weight: 600;
    color: var(--secondary-text-color);
    margin: 10px 0 6px;
  }
  .pill-row,
  .preset-row,
  .status-row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-bottom: 8px;
  }
  .pill,
  .mini-btn {
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.3));
    background: var(--secondary-background-color, rgba(127, 127, 127, 0.08));
    color: var(--primary-text-color);
    border-radius: 10px;
    padding: 8px 12px;
    min-height: 36px;
    font-size: var(--kc-font-m, 0.875rem);
    cursor: pointer;
    text-align: left;
    transition: background 0.15s ease, border-color 0.15s ease;
  }
  .mini-btn {
    padding: 6px 12px;
    min-height: 34px;
    font-size: var(--kc-font-s, 0.8125rem);
  }
  .pill:hover:not(.active),
  .mini-btn:hover:not(.active) {
    border-color: var(--primary-color, #03a9f4);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 8%, transparent);
  }
  .pill.active,
  .mini-btn.active {
    border-color: var(--primary-color, #03a9f4);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 16%, transparent);
    font-weight: 600;
  }
  .result-box,
  .panel-card {
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.28));
    border-radius: 12px;
    padding: 16px;
    background: var(--secondary-background-color, rgba(127, 127, 127, 0.05));
  }
  .result-box {
    margin-top: 10px;
  }
  .result-header {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 10px;
    flex-wrap: wrap;
    margin-bottom: 8px;
  }
  .eyebrow {
    font-size: var(--kc-font-s, 0.8125rem);
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--secondary-text-color);
  }
  .result-title,
  .panel-title {
    font-size: var(--kc-font-l, 1rem);
    font-weight: 600;
  }
  .panel-title {
    margin-bottom: 10px;
  }
  .result-subhead {
    font-size: var(--kc-font-m, 0.875rem);
    font-weight: 600;
    margin: 10px 0 4px;
  }
  .result-text {
    margin: 4px 0;
    font-size: var(--kc-font-body, 0.9375rem);
    line-height: 1.5;
  }
  .clean-list {
    margin: 4px 0 8px;
    padding-left: 18px;
    font-size: var(--kc-font-m, 0.875rem);
    line-height: 1.5;
  }
  .clean-list li {
    margin-bottom: 4px;
  }
  .result-footer {
    display: flex;
    justify-content: space-between;
    align-items: center;
    flex-wrap: wrap;
    gap: 10px;
    margin-top: 12px;
    padding-top: 10px;
    border-top: 1px solid var(--divider-color, rgba(127, 127, 127, 0.22));
  }
  .diag-footer-actions {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 10px;
  }
  .diag-ask-ai-btn {
    border-color: color-mix(in srgb, var(--primary-color, #03a9f4) 45%, transparent);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 12%, transparent);
    color: var(--primary-text-color);
    font-weight: 600;
  }
  .diag-ask-ai-btn:hover {
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 22%, transparent);
  }
  .hint {
    font-size: var(--kc-font-s, 0.8125rem);
    color: var(--secondary-text-color);
    line-height: 1.45;
  }
  .link-btn {
    display: inline-block;
    color: var(--primary-color, #03a9f4);
    font-size: var(--kc-font-m, 0.875rem);
    font-weight: 600;
    text-decoration: none;
    white-space: nowrap;
  }
  .link-btn:hover {
    text-decoration: underline;
  }
  .badge {
    display: inline-block;
    padding: 3px 9px;
    border-radius: 999px;
    font-size: var(--kc-font-s, 0.8125rem);
    font-weight: 600;
    white-space: nowrap;
    flex-shrink: 0;
    line-height: 1.3;
  }
  .badge-soft {
    background: var(--secondary-background-color, rgba(127, 127, 127, 0.14));
    color: var(--secondary-text-color);
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.28));
  }
  .badge-accent {
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 18%, transparent);
    color: var(--primary-text-color);
    border: 1px solid color-mix(in srgb, var(--primary-color, #03a9f4) 36%, transparent);
  }
  .badge-ok {
    background: rgba(76, 175, 80, 0.18);
    color: color-mix(in srgb, var(--success-color, #2e7d32) 45%, var(--primary-text-color));
    border: 1px solid rgba(76, 175, 80, 0.36);
  }
  .badge-info {
    background: rgba(33, 150, 243, 0.18);
    color: color-mix(in srgb, var(--info-color, #1565c0) 45%, var(--primary-text-color));
    border: 1px solid rgba(33, 150, 243, 0.36);
  }
  .badge-warn {
    background: rgba(255, 152, 0, 0.2);
    color: color-mix(in srgb, var(--warning-color, #e65100) 45%, var(--primary-text-color));
    border: 1px solid rgba(255, 152, 0, 0.42);
  }
  .badge-danger {
    background: rgba(244, 67, 54, 0.18);
    color: color-mix(in srgb, var(--error-color, #c62828) 45%, var(--primary-text-color));
    border: 1px solid rgba(244, 67, 54, 0.38);
  }
  /* Distinct 5-color control-tier progression T0..T4 (W-39) */
  .badge-tier-0 {
    background: var(--secondary-background-color, rgba(127, 127, 127, 0.14));
    color: var(--secondary-text-color);
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.3));
  }
  .badge-tier-1 {
    background: rgba(139, 92, 246, 0.18);
    color: color-mix(in srgb, #8b5cf6 52%, var(--primary-text-color));
    border: 1px solid rgba(139, 92, 246, 0.42);
  }
  .badge-tier-2 {
    background: rgba(245, 158, 11, 0.18);
    color: color-mix(in srgb, #d97706 50%, var(--primary-text-color));
    border: 1px solid rgba(245, 158, 11, 0.45);
  }
  .badge-tier-3 {
    background: rgba(14, 165, 233, 0.18);
    color: color-mix(in srgb, #0284c7 50%, var(--primary-text-color));
    border: 1px solid rgba(14, 165, 233, 0.44);
  }
  .badge-tier-4 {
    background: rgba(34, 197, 94, 0.18);
    color: color-mix(in srgb, #16a34a 48%, var(--primary-text-color));
    border: 1px solid rgba(34, 197, 94, 0.42);
  }
  /* Switchable single calculator layout (W-35) */
  .calc-toolbar {
    display: flex;
    justify-content: space-between;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
    margin-bottom: 12px;
  }
  .calc-subnav {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .calc-split {
    display: grid;
    grid-template-columns: minmax(260px, 1fr) minmax(300px, 1.35fr);
    gap: 20px;
    align-items: start;
  }
  .calc-controls,
  .calc-visual {
    min-width: 0;
  }
  @media (max-width: 760px) {
    .calc-split {
      grid-template-columns: 1fr;
      gap: 14px;
    }
  }
  .mix-ratio-bar {
    display: flex;
    height: 22px;
    border-radius: 8px;
    overflow: hidden;
    margin: 10px 0 4px;
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.25));
    font-size: var(--kc-font-s, 0.8125rem);
    font-weight: 600;
  }
  .mix-seg-tap {
    background: color-mix(in srgb, #f59e0b 65%, transparent);
    color: var(--primary-text-color);
    display: flex;
    align-items: center;
    justify-content: center;
    transition: width 0.15s ease;
  }
  .mix-seg-ro {
    background: color-mix(in srgb, #0ea5e9 65%, transparent);
    color: var(--primary-text-color);
    display: flex;
    align-items: center;
    justify-content: center;
    transition: width 0.15s ease;
  }
  .slider-row {
    display: flex;
    justify-content: space-between;
    font-size: var(--kc-font-m, 0.875rem);
    margin-top: 8px;
  }
  input[type="range"] {
    width: 100%;
    min-height: 28px;
    accent-color: var(--primary-color, #03a9f4);
    margin: 4px 0 2px;
    cursor: pointer;
  }
  .metric-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
    margin: 12px 0 8px;
  }
  .metric-tile {
    border-radius: 10px;
    padding: 8px 10px;
    background: var(--ha-card-background, var(--card-background-color, #fff));
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.22));
  }
  .metric-label {
    font-size: var(--kc-font-s, 0.8125rem);
    color: var(--secondary-text-color);
  }
  .metric-value {
    font-size: 1.05rem;
    font-weight: 700;
    margin-top: 2px;
  }
  .metric-value small {
    font-size: var(--kc-font-s, 0.8125rem);
    font-weight: 500;
    color: var(--secondary-text-color);
  }
  .targets-bar {
    display: flex;
    justify-content: space-between;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
    margin-bottom: 6px;
  }
  .target-live-row {
    margin-top: 4px;
  }
  .live-inline {
    font-size: var(--kc-font-s, 0.8125rem);
    padding: 2px 7px;
  }
  .targets-extra-live {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 12px;
    margin-top: 10px;
    padding: 8px 10px;
    border-radius: 10px;
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.22));
    background: var(--secondary-background-color, rgba(127, 127, 127, 0.05));
    font-size: var(--kc-font-s, 0.8125rem);
  }
  .targets-extra-tent {
    font-weight: 600;
    color: var(--secondary-text-color);
  }
  .targets-extra-item {
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }
  .targets-extra-label {
    color: var(--secondary-text-color);
  }
  .table-wrap {
    overflow-x: auto;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: var(--kc-font-m, 0.875rem);
  }
  th,
  td {
    padding: 8px 10px;
    text-align: left;
    border-bottom: 1px solid var(--divider-color, rgba(127, 127, 127, 0.22));
    white-space: nowrap;
    vertical-align: top;
  }
  th {
    font-size: var(--kc-font-s, 0.8125rem);
    color: var(--secondary-text-color);
    font-weight: 600;
  }
  /* Global table row hover highlighting (W-38) */
  tbody tr {
    transition: background-color 0.12s ease;
  }
  tbody tr:hover {
    background: color-mix(in srgb, var(--primary-text-color) 6%, transparent);
  }
  tr.row-active {
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 10%, transparent);
  }
  tbody tr.row-active:hover {
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 16%, transparent);
  }
  .search-input {
    width: 100%;
    box-sizing: border-box;
    padding: 9px 12px;
    margin-bottom: 12px;
    border-radius: 10px;
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.35));
    background: var(--ha-card-background, var(--card-background-color, #fff));
    color: var(--primary-text-color);
    font-size: var(--kc-font-body, 0.9375rem);
  }
  /* Single-column divider lists for Handbook chapters & Glossary (W-42 / W-43 / W-19) */
  .chapter-list {
    display: flex;
    flex-direction: column;
    border-top: 1px solid var(--divider-color, rgba(127, 127, 127, 0.22));
  }
  .chapter-row,
  .glossary-row {
    padding: 12px 6px;
    border-bottom: 1px solid var(--divider-color, rgba(127, 127, 127, 0.22));
    transition: background-color 0.12s ease;
  }
  .chapter-row:hover,
  .glossary-row:hover {
    background: color-mix(in srgb, var(--primary-text-color) 4%, transparent);
  }
  .chapter-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 6px 12px;
    margin-bottom: 6px;
    font-size: var(--kc-font-l, 1rem);
  }
  .chapter-head-title {
    display: inline-flex;
    align-items: center;
    gap: 8px;
  }
  .chapter-points {
    margin: 4px 0 0;
  }
  .glossary-cat-pills {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-bottom: 12px;
  }
  .glossary-row-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 6px 12px;
    margin-bottom: 4px;
  }
  .glossary-row-title {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
  }
  .glossary-term {
    font-size: var(--kc-font-body, 0.9375rem);
    font-weight: 600;
  }
  .glossary-def {
    margin: 2px 0 0;
    font-size: var(--kc-font-m, 0.875rem);
    line-height: 1.5;
    color: var(--secondary-text-color);
  }
  .glossary-row-link {
    font-size: var(--kc-font-s, 0.8125rem);
  }
  .search-bar-row {
    display: flex;
    align-items: center;
    gap: 10px;
    margin-bottom: 10px;
  }
  .search-bar-row .search-input {
    margin-bottom: 0;
    flex: 1;
  }
  .search-count {
    font-size: var(--kc-font-s, 0.8125rem);
    color: var(--secondary-text-color);
    white-space: nowrap;
  }
  .chapter-num {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 26px;
    height: 26px;
    border-radius: 6px;
    font-size: var(--kc-font-s, 0.8125rem);
    font-weight: 700;
    background: var(--primary-color, #03a9f4);
    color: var(--text-primary-color, #fff);
    flex-shrink: 0;
  }
  .checklist-box {
    margin-top: 16px;
    padding: 12px 14px;
    border-radius: 10px;
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.22));
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 4%, transparent);
  }
  .deviations-box {
    margin-bottom: 14px;
    padding: 12px 14px;
    border-radius: 10px;
    border: 1px solid color-mix(in srgb, var(--warning-color, #ff9800) 45%, transparent);
    background: color-mix(in srgb, var(--warning-color, #ff9800) 8%, transparent);
  }
  .deviation-group + .deviation-group {
    margin-top: 8px;
    padding-top: 8px;
    border-top: 1px solid var(--divider-color, rgba(127, 127, 127, 0.2));
  }
  .deviation-tent {
    font-size: var(--kc-font-m, 0.875rem);
    font-weight: 700;
    margin-bottom: 4px;
  }
  .card-footer {
    margin-top: 14px;
    padding-top: 10px;
    border-top: 1px solid var(--divider-color, rgba(127, 127, 127, 0.2));
    font-size: var(--kc-font-s, 0.8125rem);
    color: var(--secondary-text-color);
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    align-items: center;
  }
  .footer-link {
    color: var(--secondary-text-color);
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  .footer-link:hover {
    color: var(--primary-color, #03a9f4);
  }
  .header-controls {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .tent-select {
    font-weight: 600;
  }
  .live-diag-box {
    margin: 6px 0 8px;
    padding: 10px 12px;
    border-radius: 10px;
    border: 1px solid color-mix(in srgb, var(--primary-color, #03a9f4) 35%, transparent);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 6%, transparent);
  }
  .live-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(170px, 240px));
    gap: 8px;
  }
  @media (max-width: 520px) {
    .live-grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }
  .live-chip {
    padding: 6px 8px;
    border-radius: 8px;
    background: var(--ha-card-background, var(--card-background-color, rgba(127, 127, 127, 0.08)));
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.2));
  }
  .live-chip-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 6px;
    font-size: var(--kc-font-s, 0.8125rem);
    font-weight: 600;
  }
  .zone-picker-wrap {
    display: flex;
    align-items: center;
    gap: 10px;
    margin-bottom: 8px;
  }
  .zone-svg {
    flex-shrink: 0;
    border-radius: 8px;
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.25));
    background: var(--secondary-background-color, rgba(127, 127, 127, 0.06));
    padding: 3px;
  }
  .diag-visual-row {
    display: flex;
    flex-wrap: wrap;
    gap: 14px;
    align-items: flex-start;
    margin: 8px 0;
  }
  .symptom-svg-card {
    width: 142px;
    flex-shrink: 0;
    text-align: center;
  }
  .symptom-svg {
    display: block;
    margin: 0 auto;
  }
  .symptom-svg-caption {
    font-size: var(--kc-font-s, 0.8125rem);
    line-height: 1.3;
    color: var(--secondary-text-color);
    margin-top: 4px;
  }
  .ai-panel-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px;
    margin-bottom: 10px;
  }
  .ai-chips-row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-bottom: 10px;
  }
  .ai-chip {
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.32));
    background: var(--ha-card-background, var(--card-background-color, transparent));
    color: var(--primary-text-color);
    border-radius: 999px;
    padding: 6px 12px;
    font-size: var(--kc-font-s, 0.8125rem);
    font-weight: 500;
    cursor: pointer;
    transition: background 0.15s ease, border-color 0.15s ease;
  }
  .ai-chip:hover {
    border-color: var(--primary-color, #03a9f4);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 10%, transparent);
  }
  .ai-chip.active {
    border-color: var(--primary-color, #03a9f4);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 16%, transparent);
    color: var(--primary-color, #03a9f4);
    font-weight: 600;
  }
  .ai-input-row {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
    align-items: center;
  }
  .ai-toolbar-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    margin-top: 8px;
  }
  .ai-sources-dropdown {
    position: relative;
  }
  .ai-sources-dropdown > summary {
    list-style: none;
  }
  .ai-sources-dropdown > summary::-webkit-details-marker {
    display: none;
  }
  .ai-tool-btn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.32));
    background: var(--ha-card-background, var(--card-background-color, transparent));
    color: var(--secondary-text-color);
    border-radius: 8px;
    padding: 6px 11px;
    min-height: 34px;
    font-size: var(--kc-font-s, 0.8125rem);
    font-weight: 600;
    cursor: pointer;
    box-sizing: border-box;
  }
  .ai-tool-btn:hover:not(:disabled) {
    border-color: var(--primary-color, #03a9f4);
    color: var(--primary-text-color);
  }
  .ai-tool-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
  .ai-sources-menu {
    position: absolute;
    left: 0;
    top: calc(100% + 4px);
    z-index: 20;
    min-width: 230px;
    padding: 8px 10px;
    border-radius: 10px;
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.35));
    background: var(--ha-card-background, var(--card-background-color, #fff));
    box-shadow: 0 6px 20px rgba(0, 0, 0, 0.16);
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .ai-sources-menu-title {
    font-size: var(--kc-font-s, 0.8125rem);
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--secondary-text-color);
    margin-bottom: 2px;
  }
  .ai-source-option {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: var(--kc-font-m, 0.875rem);
    color: var(--primary-text-color);
    cursor: pointer;
    padding: 2px 0;
  }
  .ai-file-input {
    display: none;
  }
  .ai-photo-strip {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 8px;
  }
  .ai-photo-thumb {
    position: relative;
    width: 64px;
    height: 64px;
    border-radius: 8px;
    overflow: hidden;
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.32));
    background: var(--secondary-background-color, rgba(127, 127, 127, 0.08));
  }
  .ai-photo-thumb img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
  .ai-photo-remove {
    position: absolute;
    top: 2px;
    right: 2px;
    width: 20px;
    height: 20px;
    border: none;
    border-radius: 999px;
    background: rgba(0, 0, 0, 0.72);
    color: #fff;
    font-size: 0.85rem;
    line-height: 1;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 0;
  }
  .ai-result-box {
    margin-top: 12px;
    padding: 14px 16px;
    border-radius: 10px;
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.28));
    background: var(--ha-card-background, var(--card-background-color, rgba(127, 127, 127, 0.06)));
  }
  .ai-md {
    font-size: var(--kc-font-body, 0.9375rem);
    line-height: 1.55;
    color: var(--primary-text-color);
  }
  .ai-md > :first-child {
    margin-top: 0;
  }
  .ai-md > :last-child {
    margin-bottom: 0;
  }
  .ai-md h3,
  .ai-md h4 {
    margin: 12px 0 6px;
    font-size: var(--kc-font-l, 1rem);
    font-weight: 700;
    color: var(--primary-text-color);
  }
  .ai-md h4 {
    font-size: var(--kc-font-body, 0.9375rem);
  }
  .ai-md p {
    margin: 6px 0;
  }
  .ai-md ul,
  .ai-md ol {
    margin: 6px 0;
    padding-left: 20px;
  }
  .ai-md li {
    margin: 3px 0;
  }
  .ai-md code {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 0.85em;
    padding: 1px 5px;
    border-radius: 4px;
    background: var(--secondary-background-color, rgba(127, 127, 127, 0.14));
  }
  .ai-md-code {
    margin: 8px 0;
    padding: 8px 10px;
    border-radius: 6px;
    overflow-x: auto;
    background: var(--secondary-background-color, rgba(127, 127, 127, 0.12));
  }
  .ai-md-code code {
    padding: 0;
    background: transparent;
  }
  .ai-md blockquote {
    margin: 8px 0;
    padding: 4px 10px;
    border-left: 3px solid var(--primary-color, #03a9f4);
    color: var(--secondary-text-color);
  }
  .ai-md-table-wrap {
    overflow-x: auto;
    margin: 8px 0;
  }
  .ai-md table {
    width: 100%;
    border-collapse: collapse;
    font-size: var(--kc-font-m, 0.875rem);
  }
  .ai-md th,
  .ai-md td {
    padding: 5px 8px;
    border-bottom: 1px solid var(--divider-color, rgba(127, 127, 127, 0.22));
    white-space: normal;
  }
  .ai-md hr {
    border: none;
    border-top: 1px solid var(--divider-color, rgba(127, 127, 127, 0.25));
    margin: 10px 0;
  }
  .ai-md a {
    color: var(--primary-color, #03a9f4);
  }
  .ai-pre {
    margin: 0;
    white-space: pre-wrap;
    font-family: inherit;
    font-size: var(--kc-font-m, 0.875rem);
    line-height: 1.5;
  }
  .setup-report + .setup-report {
    margin-top: 18px;
    padding-top: 16px;
    border-top: 1px solid var(--divider-color, rgba(127, 127, 127, 0.22));
  }
  .setup-detail-cell {
    white-space: normal;
    min-width: 160px;
  }
  .setup-row-muted td:first-child {
    color: var(--secondary-text-color);
  }
  .setup-rec-list {
    list-style: none;
    padding: 0;
    margin: 0;
    display: flex;
    flex-direction: column;
  }
  .setup-rec-item {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    font-size: var(--kc-font-m, 0.875rem);
    line-height: 1.5;
    padding: 8px 0;
    border-bottom: 1px solid var(--divider-color, rgba(127, 127, 127, 0.2));
  }
  .setup-rec-item:last-child {
    border-bottom: 0;
    padding-bottom: 0;
  }
  .tier-legend {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 12px;
    margin-bottom: 12px;
    padding: 8px 12px;
    border-radius: 10px;
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.22));
    background: var(--secondary-background-color, rgba(127, 127, 127, 0.05));
    font-size: var(--kc-font-s, 0.8125rem);
  }
  .tier-legend-title {
    font-weight: 600;
    color: var(--secondary-text-color);
  }
  .tier-legend-item {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    color: var(--primary-text-color);
  }
  .setup-header-badges {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }
  /* Distinct importance colors + uniform 14x14 inline SVG alignment (W-39 / W-40) */
  .setup-imp-cell {
    font-size: var(--kc-font-s, 0.8125rem);
    font-weight: 600;
  }
  .setup-imp-wrap {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    line-height: 1.25;
  }
  .imp-icon {
    display: inline-block;
    width: 14px;
    height: 14px;
    flex-shrink: 0;
    vertical-align: middle;
  }
  .imp-core {
    color: var(--primary-color, #03a9f4);
  }
  .imp-high {
    color: var(--warning-color, #d97706);
  }
  .imp-situational {
    color: #0d9488;
  }
  .imp-optional {
    color: var(--secondary-text-color);
  }
  .imp-not-needed {
    color: var(--secondary-text-color);
    opacity: 0.65;
  }
  .setup-row-status {
    display: inline-block;
    margin-left: 6px;
    font-size: var(--kc-font-s, 0.8125rem);
  }
  .setup-row-ok {
    color: var(--success-color, #2e7d32);
    font-weight: 500;
  }
  .setup-rec-link {
    border: none;
    background: transparent;
    padding: 0;
    margin-left: 6px;
    color: var(--warning-color, #e68a00);
    font-size: var(--kc-font-s, 0.8125rem);
    font-weight: 600;
    cursor: pointer;
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  .chart-box {
    margin: 8px 0 12px;
    padding: 10px 10px 8px;
    border-radius: 10px;
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.22));
    background: var(--ha-card-background, var(--card-background-color, #fff));
  }
  .chart-box-compact {
    margin: 0;
    padding: 8px 10px;
  }
  .guide-svg-chart {
    display: block;
    width: 100%;
    height: auto;
    overflow: visible;
  }
  .chart-legend {
    display: flex;
    flex-wrap: wrap;
    gap: 6px 12px;
    margin-top: 6px;
    font-size: var(--kc-font-s, 0.8125rem);
    color: var(--secondary-text-color);
    justify-content: center;
  }
  .chart-legend-item {
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }
  .chart-swatch {
    display: inline-block;
    width: 10px;
    height: 10px;
    border-radius: 3px;
    background: var(--swatch);
  }
  .chart-swatch-dot {
    border-radius: 999px;
  }
  .chart-swatch-dashed {
    height: 0;
    width: 14px;
    background: transparent;
    border-top: 2px dashed var(--swatch);
    border-radius: 0;
  }
`;var Or={ATTRIBUTE:1,CHILD:2,PROPERTY:3,BOOLEAN_ATTRIBUTE:4,EVENT:5,ELEMENT:6},le=s=>(...i)=>({_$litDirective$:s,values:i}),oe=class{constructor(i){}get _$AU(){return this._$AM._$AU}_$AT(i,t,e){this._$Ct=i,this._$AM=t,this._$Ci=e}_$AS(i,t){return this.update(i,t)}update(i,t){return this.render(...t)}};var Mt=class extends oe{constructor(i){if(super(i),this.it=m,i.type!==Or.CHILD)throw Error(this.constructor.directiveName+"() can only be used in child bindings")}render(i){if(i===m||i==null)return this._t=void 0,this.it=i;if(i===mt)return i;if(typeof i!="string")throw Error(this.constructor.directiveName+"() called with a non-string value");if(i===this.it)return this._t;this.it=i;let t=[i];return t.raw=t,this._t={_$litType$:this.constructor.resultType,strings:t,values:[]}}};Mt.directiveName="unsafeHTML",Mt.resultType=1;var _t=le(Mt);var wa=/^https?:\/\/[^\s<>"']+$/i;function Tt(s){let i=P(s),t=[],e=n=>{let o=t.length;return t.push(n),`\0TOK${o}\0`},a=i.replace(/`([^`\n]+)`/g,(n,o)=>e(`<code>${o}</code>`)).replace(/\[([^\]]+)\]\(([^)\s]+)\)/g,(n,o,l)=>{let c=l.replace(/&amp;/g,"&").replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/&lt;/g,"<").replace(/&gt;/g,">");if(!wa.test(c))return o;let u=P(c),d=o.replace(/\*\*([^*\n]+)\*\*/g,"<strong>$1</strong>").replace(/__([^_\n]+)__/g,"<strong>$1</strong>").replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g,"$1<em>$2</em>");return e(`<a href="${u}" target="_blank" rel="noopener noreferrer">${d}</a>`)});a=a.replace(/\*\*([^*\n]+)\*\*/g,"<strong>$1</strong>"),a=a.replace(/__([^_\n]+)__/g,"<strong>$1</strong>"),a=a.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g,"$1<em>$2</em>");for(let n=0;n<2;n+=1)a=a.replace(/\u0000TOK(\d+)\u0000/g,(o,l)=>{let c=Number(l);return t[c]??""});return a}function Fe(s){return s.trim().replace(/^\|/,"").replace(/\|$/,"").split("|").map(t=>t.trim())}function Kr(s){let i=Fe(s);return i.length>=2&&i.every(t=>/^:?-{3,}:?$/.test(t))}function Hr(s){let i=String(s||"").replace(/\r\n?/g,`
`).trim();if(!i)return"";let t=i.split(`
`),e=[],r=0;for(;r<t.length;){let a=t[r],n=a.trim();if(!n){r+=1;continue}if(/^```/.test(n)){let c=[];for(r+=1;r<t.length&&!/^```/.test(t[r].trim());)c.push(t[r]),r+=1;r<t.length&&(r+=1),e.push(`<pre class="ai-md-code"><code>${P(c.join(`
`))}</code></pre>`);continue}if(/^([-*_])\1{2,}$/.test(n)){e.push("<hr>"),r+=1;continue}let o=/^(#{1,6})\s+(.+?)\s*#*$/.exec(n);if(o){let u=o[1].length<=2?"h3":"h4";e.push(`<${u}>${Tt(o[2])}</${u}>`),r+=1;continue}if(n.includes("|")&&r+1<t.length&&Kr(t[r+1])){let c=Fe(a);r+=2;let u=[];for(;r<t.length&&t[r].trim()!==""&&t[r].includes("|");)u.push(Fe(t[r])),r+=1;let d=`<thead><tr>${c.map(g=>`<th>${Tt(g)}</th>`).join("")}</tr></thead>`,h=u.length?`<tbody>${u.map(g=>`<tr>${c.map((b,f)=>`<td>${Tt(g[f]??"")}</td>`).join("")}</tr>`).join("")}</tbody>`:"";e.push(`<div class="ai-md-table-wrap"><table>${d}${h}</table></div>`);continue}if(/^>\s?/.test(n)){let c=[];for(;r<t.length&&/^>\s?/.test(t[r].trim());)c.push(t[r].trim().replace(/^>\s?/,"")),r+=1;e.push(`<blockquote>${c.map(u=>Tt(u)).join("<br>")}</blockquote>`);continue}if(/^[-*•]\s+/.test(n)){let c=[];for(;r<t.length&&/^[-*•]\s+/.test(t[r].trim());)c.push(`<li>${Tt(t[r].trim().replace(/^[-*•]\s+/,""))}</li>`),r+=1;e.push(`<ul>${c.join("")}</ul>`);continue}if(/^\d+[.)]\s+/.test(n)){let c=[];for(;r<t.length&&/^\d+[.)]\s+/.test(t[r].trim());)c.push(`<li>${Tt(t[r].trim().replace(/^\d+[.)]\s+/,""))}</li>`),r+=1;e.push(`<ol>${c.join("")}</ol>`);continue}let l=[];for(;r<t.length&&t[r].trim()!==""&&!/^(#{1,6}\s+|```|>\s?|[-*•]\s+|\d+[.)]\s+|([-*_])\2{2,}$)/.test(t[r].trim())&&!(t[r].includes("|")&&r+1<t.length&&Kr(t[r+1]));)l.push(Tt(t[r].trim())),r+=1;l.length&&e.push(`<p>${l.join("<br>")}</p>`)}return e.join(`
`)}var ka=["live_climate","statistics","hardware"];function Sa(s){return Array.isArray(s.ai_sections)&&s.ai_sections.length>0?s.ai_sections:[...ka]}function Ca(s,i){if(i.selectedSections===null)return[...s];let t=new Set(i.selectedSections);return s.filter(e=>t.has(e))}function Ne(s,i){let t=i.ai_prompts?.symptom_text;return t?t.replace("{cause}",s.cause).replace("{symptom}",s.label):`${s.cause} (${s.label})`}function Ma(s,i,t,e,r){let a=r.ai_prompts;if(!a)return[];let n=[];return a.overall_label&&a.overall_text&&n.push({id:"overall",label:a.overall_label,text:a.overall_text}),a.climate_label&&a.climate_text&&n.push({id:"climate",label:a.climate_label,text:a.climate_text}),(t.includes("camera")||i.photos.length>0)&&a.leaf_photo_label&&a.leaf_photo_text&&n.push({id:"leaf_photo",label:a.leaf_photo_label,text:a.leaf_photo_text}),s.phase==="drying"||s.phase==="curing"?a.drying_label&&a.drying_text&&n.push({id:"drying",label:a.drying_label,text:a.drying_text}):a.phase_label&&a.phase_text&&n.push({id:"phase",label:a.phase_label,text:a.phase_text}),t.includes("energy")&&a.energy_label&&a.energy_text&&n.push({id:"energy",label:a.energy_label,text:a.energy_text}),e&&a.symptom_label&&a.symptom_text&&e.cause&&n.push({id:`symptom_${e.id}`,label:a.symptom_label.replace("{cause}",e.cause),text:Ne(e,r)}),n}function Br({loc:s,activeCtx:i,aiState:t,activeSymptom:e,callbacks:r}){let a=s.ui;if(!i||!i.ai_task_entity||!i.entities?.status||!t){let g=i?.name||"Growbox",b=(a.ai_setup_hint||"Configure an AI Task entity in KrautControl options to enable the read-only AI Grow Check for {tent}.").replace("{tent}",g);return p`
      <div class="section-block">
        <div class="panel-card ai-panel">
          <div class="ai-panel-head">
            <div class="panel-title" style="margin-bottom: 0;">✨ ${a.ai_title}</div>
            <span class="badge badge-soft">${a.ai_readonly_badge||"Read-Only"}</span>
          </div>
          <p class="result-text">${b}</p>
        </div>
      </div>
    `}let n=Sa(i),o=Ca(n,t),l=new Set(o),c=Ma(i,t,n,e,a),u=o.length===n.length?(a.ai_sources_all||"Data: All ({total}/{total})").replace(/\{total\}/g,String(n.length)):(a.ai_sources_btn||"Data: {selected}/{total}").replace("{selected}",String(o.length)).replace("{total}",String(n.length)),d=t.photos.length>=3,h=m;if(t.error)h=p`
      <p class="hint" role="alert" style="color: var(--error-color, #d9534f); margin-top: 8px;">
        ${a.ai_error} ${t.error}
      </p>
    `;else if(t.result){let g=t.result.camera_attached?a.ai_cam_yes:t.result.camera_skipped_reason==="dark_period_guard"?a.ai_cam_dark:t.result.camera_skipped_reason==="disabled"&&a.ai_cam_disabled||a.ai_cam_no,b=Number(t.result.user_photos_attached||0),f=Hr(t.result.analysis||"");h=p`
      <div class="ai-result-box">
        <div class="status-row" style="margin-bottom: 8px;">
          <span class="badge badge-soft">${i.name}</span>
          <span class="badge ${t.result.camera_attached?"badge-ok":"badge-soft"}">
            ${g}
          </span>
          ${b>0?p`
                <span class="badge badge-ok">
                  📷
                  ${(a.ai_photo_badge||"+{count} photo(s)").replace("{count}",String(b))}
                </span>
              `:m}
        </div>
        <div class="ai-md">${_t(f)}</div>
      </div>
    `}return p`
    <div class="section-block">
      <div class="panel-card ai-panel">
        <div class="ai-panel-head">
          <div class="panel-title" style="margin-bottom: 0;">
            ✨ ${a.ai_title} · ${i.name}
          </div>
          <span class="badge badge-soft">${a.ai_readonly_badge||"Read-Only"}</span>
        </div>
        ${c.length>0?p`
              <div class="ai-chips-row">
                ${c.map(g=>p`
                    <button
                      type="button"
                      class="ai-chip ${t.focus.trim()===g.text.trim()?"active":""}"
                      data-ai-chip=${g.id}
                      @click=${()=>r.onSelectAiPrompt(g.text)}
                    >
                      ${g.label}
                    </button>
                  `)}
              </div>
            `:m}
        <form
          class="ai-input-row"
          id="form-ai-check"
          @submit=${g=>{g.preventDefault(),r.onRunAiCheck()}}
        >
          <input
            id="in-ai-focus"
            class="search-input"
            style="margin-bottom: 0; flex: 1;"
            type="text"
            aria-label=${a.ai_focus_placeholder}
            placeholder=${a.ai_focus_placeholder}
            .value=${t.focus}
            @input=${g=>{let b=g.target;b&&r.onAiFocusInput(b.value)}}
          />
          <button
            type="submit"
            class="pill active"
            id="btn-run-ai"
            ?disabled=${t.busy}
          >
            ${t.busy?a.ai_running:a.ai_run_btn}
          </button>
        </form>
        <div class="ai-toolbar-row">
          <details class="ai-sources-dropdown" id="ai-sources-dropdown">
            <summary
              class="ai-tool-btn"
              aria-label=${a.ai_sources_title||"Context data sources"}
            >
              <span>${u}</span>
              <span aria-hidden="true">▾</span>
            </summary>
            <div class="ai-sources-menu">
              <div class="ai-sources-menu-title">
                ${a.ai_sources_title||"Context data sources"}
              </div>
              ${n.map(g=>{let b=a.ai_sources?.[g]||g;return p`
                  <label class="ai-source-option">
                    <input
                      type="checkbox"
                      data-ai-section=${g}
                      .checked=${l.has(g)}
                      @change=${()=>r.onToggleAiSection(g)}
                    />
                    <span>${b}</span>
                  </label>
                `})}
            </div>
          </details>
          <input
            id="in-ai-photos"
            class="ai-file-input"
            type="file"
            accept="image/*"
            multiple
            @change=${g=>{let b=g.target;b?.files&&b.files.length>0&&(r.onAddAiPhotos(b.files),b.value="")}}
          />
          <button
            type="button"
            class="ai-tool-btn"
            id="btn-ai-photo"
            title=${a.ai_photo_btn_title||""}
            ?disabled=${d||t.busy}
            @click=${g=>{g.currentTarget?.getRootNode()?.getElementById("in-ai-photos")?.click()}}
          >
            📷 ${a.ai_photo_btn||"Photo"}${t.photos.length>0?` (${t.photos.length}/${3})`:""}
          </button>
        </div>
        ${t.photos.length>0?p`
              <div class="ai-photo-strip">
                ${t.photos.map(g=>p`
                    <div class="ai-photo-thumb" data-photo-id=${g.id}>
                      <img src=${g.previewUrl} alt=${g.name} />
                      <button
                        type="button"
                        class="ai-photo-remove"
                        ?disabled=${t.busy}
                        aria-label=${a.ai_photo_remove||"Remove photo"}
                        @click=${()=>r.onRemoveAiPhoto(g.id)}
                      >
                        ×
                      </button>
                    </div>
                  `)}
              </div>
            `:m}
        ${h}
      </div>
    </div>
  `}var Ur=["var(--primary-color, #03a9f4)","#9c27b0","#e91e63","#009688","#ff5722","#3f51b5"];function ze(s){return Ur[s%Ur.length]}function bt(s,i,t){return Math.min(t,Math.max(i,s))}function Ta(s){let i=String(s||"").split("/")[0].split("(")[0].trim();return i.length>13?`${i.slice(0,12)}\u2026`:i}function Gr({phases:s,metric:i="vpd",lang:t="en",sep:e=".",activePhase:r=null,activeEntries:a=null,live:n=null,liveEntries:o=null,t:l={}}){let c=Array.isArray(s)?s:[];if(c.length===0)return"";let u=640,d=204,h=44,g=16,b=16,f=40,y=u-h-g,L=d-b-f,S=y/c.length,R={vpd:{min:.2,max:1.8,ticks:[.4,.8,1.2,1.6],unit:"kPa",dec:2,key:"vpd"},temp:{min:15,max:28,ticks:[16,20,24,28],unit:"\xB0C",dec:1,key:"temp"},rh:{min:35,max:75,ticks:[40,50,60,70],unit:"%",dec:0,key:"rh"},dli:{min:0,max:55,ticks:[0,15,30,45],unit:"mol/m\xB2/d",dec:0,key:"dli"}},$=R[i]||R.vpd,C=k=>h+S*(k+.5),j=k=>b+L*(1-(bt(k,$.min,$.max)-$.min)/($.max-$.min)),A=$.ticks.map(k=>{let D=j(k).toFixed(1);return`
        <line x1="${h}" y1="${D}" x2="${u-g}" y2="${D}" stroke="var(--divider-color, rgba(127,127,127,0.22))" stroke-width="1" />
        <text x="${h-6}" y="${(Number(D)+3.5).toFixed(1)}" text-anchor="end" font-size="10" fill="var(--secondary-text-color, #888)">${P(x(k,e,i==="vpd"?1:0))}</text>
      `}).join(""),F=new Set;if(Array.isArray(a)&&a.length>0)for(let k of a)k?.phase&&F.add(k.phase);else r&&F.add(r);let T=c.map((k,D)=>{if(!F.has(k.phase))return"";let K=(h+S*D+2).toFixed(1),B=Math.max(4,S-4).toFixed(1);return`<rect x="${K}" y="${b}" width="${B}" height="${L}" rx="6" fill="var(--primary-color, #03a9f4)" fill-opacity="0.11" />`}).join(""),U=(k,D,K,B=0,w=10)=>{let z=[],G=[];for(let I=0;I<c.length;I++){let Q=k(c[I]);if(!Array.isArray(Q)||Q.length<2)continue;let st=C(I)+B,$t=j(Q[1]),wt=j(Q[0]);z.push({x:st,yHi:$t,yLo:wt});let Kt=Math.max(3,wt-$t),xi=`${c[I].names?.[t]||c[I].names?.en||c[I].phase}: ${x(Q[0],e,$.dec)}\u2013${x(Q[1],e,$.dec)} ${$.unit}`;G.push(`<rect x="${(st-w/2).toFixed(1)}" y="${$t.toFixed(1)}" width="${w}" height="${Kt.toFixed(1)}" rx="3" fill="${D}" stroke="${K}" stroke-width="1.2"><title>${P(xi)}</title></rect>`)}let et="";if(z.length>=2){let I=z.map(st=>`${st.x.toFixed(1)},${st.yHi.toFixed(1)}`).join(" "),Q=[...z].reverse().map(st=>`${st.x.toFixed(1)},${st.yLo.toFixed(1)}`).join(" ");et=`<polygon points="${I} ${Q}" fill="${D}" fill-opacity="0.28" />`}return`${et}${G.join("")}`},V="",H=[];if(i==="temp")V+=U(k=>k.day_temp_c,"rgba(255, 152, 0, 0.45)","rgba(230, 126, 0, 0.9)",-6,9),V+=U(k=>k.night_temp_c,"rgba(33, 150, 243, 0.42)","rgba(30, 136, 229, 0.9)",6,9),H=[{color:"rgba(255, 152, 0, 0.85)",label:l.chart_day_temp||"Day \xB0C"},{color:"rgba(33, 150, 243, 0.85)",label:l.chart_night_temp||"Night \xB0C"}];else if(i==="rh"){V+=U(D=>D.target_rh_pct,"rgba(33, 150, 243, 0.42)","rgba(30, 136, 229, 0.9)",0,12);let k=c.map((D,K)=>Number.isFinite(D.hard_max_rh_pct)?`${C(K).toFixed(1)},${j(D.hard_max_rh_pct).toFixed(1)}`:null).filter(D=>!!D);k.length>=2&&(V+=`<polyline points="${k.join(" ")}" fill="none" stroke="rgba(244, 67, 54, 0.78)" stroke-width="1.5" stroke-dasharray="4 3" />`),H=[{color:"rgba(33, 150, 243, 0.85)",label:l.chart_target_band||"Target band"},{color:"rgba(244, 67, 54, 0.85)",label:l.chart_rh_cap||"Max RH cap",dashed:!0}]}else i==="dli"?(V+=U(k=>k.dli_mol_m2_d,"rgba(255, 193, 7, 0.48)","rgba(230, 162, 0, 0.92)",0,12),H=[{color:"rgba(230, 162, 0, 0.92)",label:l.chart_target_band||"Target band"}]):(V+=U(k=>k.leaf_vpd_kpa,"rgba(76, 175, 80, 0.42)","rgba(56, 142, 60, 0.92)",0,12),H=[{color:"rgba(76, 175, 80, 0.88)",label:l.chart_target_band||"Target band"}]);let _="",M=[];if(Array.isArray(o)&&o.length>0)o.forEach((k,D)=>{let K=k?.phase?c.findIndex(w=>w.phase===k.phase):-1,B=k?.live?.[$.key];K>=0&&typeof B=="number"&&Number.isFinite(B)&&M.push({name:k.name||l.chart_live_marker||"Live",phaseIdx:K,val:B,color:ze(D)})});else{let k=r?c.findIndex(K=>K.phase===r):-1,D=n?.[$.key];k>=0&&typeof D=="number"&&Number.isFinite(D)&&M.push({name:n?.tentName||l.chart_live_marker||"Live",phaseIdx:k,val:D,color:ze(0)})}let v=new Map;for(let k of M){let D=v.get(k.phaseIdx)||[];D.push(k),v.set(k.phaseIdx,D)}for(let k of v.values()){let D=Math.min(16,(S-10)/Math.max(1,k.length));k.forEach((K,B)=>{let w=(B-(k.length-1)/2)*D,z=C(K.phaseIdx)+w,G=j(K.val),et=`${x(K.val,e,$.dec)} ${$.unit}`,Q=G<b+22||k.length>1&&B%2===1?Math.min(b+L-4,G+16):Math.max(b+10,G-10);_+=`
        <g>
          <title>${P(K.name)}: ${P(et)}</title>
          <circle cx="${z.toFixed(1)}" cy="${G.toFixed(1)}" r="6" fill="var(--ha-card-background, var(--card-background-color, #fff))" stroke="${K.color}" stroke-width="2.5" />
          <circle cx="${z.toFixed(1)}" cy="${G.toFixed(1)}" r="2.6" fill="${K.color}" />
          <text x="${z.toFixed(1)}" y="${Q.toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--primary-text-color, #222)">${P(et)}</text>
        </g>
      `,H.push({color:K.color,label:K.name,dot:!0})})}let E=c.map((k,D)=>{let K=k.names?.[t]||k.names?.en||k.phase,B=Ta(K),w=F.has(k.phase);return`<text x="${C(D).toFixed(1)}" y="${d-22}" text-anchor="middle" font-size="10" font-weight="${w?"700":"500"}" fill="${w?"var(--primary-text-color, #222)":"var(--secondary-text-color, #888)"}"><title>${P(K)}</title>${P(B)}</text>`}).join(""),O=H.map(k=>`
        <span class="chart-legend-item">
          <span class="chart-swatch ${k.dot?"chart-swatch-dot":""} ${k.dashed?"chart-swatch-dashed":""}" style="--swatch: ${k.color};"></span>
          ${P(k.label)}
        </span>
      `).join(""),N=`${l.chart_phase_title||"Phase targets"} (${$.unit})`;return`
    <div class="chart-box">
      <svg class="guide-svg-chart" viewBox="0 0 ${u} ${d}" role="img" aria-label="${P(N)}">
        ${A}
        ${T}
        ${V}
        ${_}
        ${E}
        <text x="${h}" y="11" font-size="10" font-weight="600" fill="var(--secondary-text-color, #888)">${P($.unit)}</text>
      </svg>
      <div class="chart-legend">${O}</div>
    </div>
  `}function Wr({airTemp:s,rh:i,leafOffset:t,sep:e=".",live:r=null,tentName:a=null,t:n={}}){let j=12.363636363636363,A=(I,Q)=>I<.4||Q<2?"rgba(244, 67, 54, 0.34)":I<=.8?"rgba(33, 150, 243, 0.32)":I<=1.2?"rgba(76, 175, 80, 0.36)":I<=1.6?"rgba(0, 150, 136, 0.38)":"rgba(255, 152, 0, 0.36)",F="";for(let I=0;I<11;I++){let Q=85-(I+.5)*5;for(let st=0;st<10;st++){let $t=14+(st+.5)*2,wt=Nt($t,Q,t),Kt=(36+st*31.4).toFixed(1),Et=(12+I*j).toFixed(1);F+=`<rect x="${Kt}" y="${Et}" width="${(31.4+.4).toFixed(1)}" height="${(j+.4).toFixed(1)}" fill="${A(wt.leafVpd,wt.spreadC)}" />`}}let T=I=>36+(bt(I,14,34)-14)/20*314,U=I=>12+(1-(bt(I,30,85)-30)/55)*136,V=[14,18,22,26,30,34].map(I=>`<text x="${T(I).toFixed(1)}" y="164" text-anchor="middle" font-size="9.5" fill="var(--secondary-text-color, #888)">${I}\xB0</text>`).join(""),H=[30,50,70,85].map(I=>`<text x="31" y="${(U(I)+3).toFixed(1)}" text-anchor="end" font-size="9.5" fill="var(--secondary-text-color, #888)">${I}%</text>`).join(""),_=a||n.chart_live_marker||"Live",M="",v=r?.temp,E=r?.rh,O=typeof v=="number"&&Number.isFinite(v)&&typeof E=="number"&&Number.isFinite(E);if(O){let I=T(v).toFixed(1),Q=U(E).toFixed(1);M=`<circle cx="${I}" cy="${Q}" r="4.5" fill="none" stroke="var(--primary-text-color, #222)" stroke-width="1.8" stroke-dasharray="2 1.5"><title>${P(_)}: ${P(x(v,e,1))} \xB0C / ${P(x(E,e,0))}%</title></circle>`}let N=T(s),k=U(i),D=Nt(s,i,t),K=`${x(D.leafVpd,e,2)} kPa`,B=54,w=N+8+B>350?N-8-B:N+8,z=bt(k-9,14,130),et=[{color:"rgba(244, 67, 54, 0.55)",label:n.chart_vpd_low||"<0.4"},{color:"rgba(33, 150, 243, 0.55)",label:n.chart_vpd_seedling||"0.4\u20130.8"},{color:"rgba(76, 175, 80, 0.6)",label:n.chart_vpd_veg||"0.8\u20131.2"},{color:"rgba(0, 150, 136, 0.62)",label:n.chart_vpd_flower||"1.2\u20131.6"},{color:"rgba(255, 152, 0, 0.6)",label:n.chart_vpd_high||">1.6"},...O?[{color:"var(--primary-color, #03a9f4)",label:_,dot:!0}]:[]].map(I=>`<span class="chart-legend-item"><span class="chart-swatch ${I.dot?"chart-swatch-dot":""}" style="--swatch: ${I.color};"></span>${P(I.label)}</span>`).join("");return`
    <div class="chart-box chart-box-compact">
      <svg class="guide-svg-chart" viewBox="0 0 360 176" role="img" aria-label="${P(n.chart_vpd_map_title||"Leaf VPD map")}">
        <rect x="36" y="12" width="314" height="136" rx="4" fill="none" stroke="var(--divider-color, rgba(127,127,127,0.3))" />
        ${F}
        <line x1="${N.toFixed(1)}" y1="12" x2="${N.toFixed(1)}" y2="148" stroke="var(--primary-text-color, #222)" stroke-opacity="0.45" stroke-width="1" stroke-dasharray="3 2" />
        <line x1="36" y1="${k.toFixed(1)}" x2="350" y2="${k.toFixed(1)}" stroke="var(--primary-text-color, #222)" stroke-opacity="0.45" stroke-width="1" stroke-dasharray="3 2" />
        ${M}
        <circle cx="${N.toFixed(1)}" cy="${k.toFixed(1)}" r="5" fill="var(--ha-card-background, var(--card-background-color, #fff))" stroke="var(--primary-color, #03a9f4)" stroke-width="2.4" />
        <rect x="${w.toFixed(1)}" y="${z.toFixed(1)}" width="${B}" height="16" rx="4" fill="var(--ha-card-background, var(--card-background-color, #fff))" fill-opacity="0.92" stroke="var(--divider-color, rgba(127,127,127,0.35))" stroke-width="0.8" />
        <text x="${(w+B/2).toFixed(1)}" y="${(z+11.5).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--primary-text-color, #222)">${P(K)}</text>
        ${V}
        ${H}
      </svg>
      <div class="chart-legend">${et}</div>
    </div>
  `}function qr({dli:s,targetBand:i=null,liveDli:t=null,tentName:e=null,sep:r=".",t:a={}}){let b=F=>10+bt(F,0,60)/60*340,f=[{from:0,to:12,color:"rgba(33, 150, 243, 0.25)",label:"<12"},{from:12,to:18,color:"rgba(33, 150, 243, 0.42)",label:"12\u201318"},{from:18,to:40,color:"rgba(76, 175, 80, 0.42)",label:"18\u201340"},{from:40,to:50,color:"rgba(0, 150, 136, 0.48)",label:"40\u201350"},{from:50,to:60,color:"rgba(255, 152, 0, 0.45)",label:"50+"}],y=f.map(F=>{let T=b(F.from),U=b(F.to)-T;return`<rect x="${T.toFixed(1)}" y="24" width="${U.toFixed(1)}" height="16" fill="${F.color}" />`}).join(""),L="";if(Array.isArray(i)&&i.length>=2){let F=b(i[0]),T=b(i[1]);L=`<rect x="${F.toFixed(1)}" y="22" width="${Math.max(4,T-F).toFixed(1)}" height="20" rx="3" fill="none" stroke="var(--primary-color, #03a9f4)" stroke-width="2" />`}let S=e||a.chart_live_marker||"Live",R="",$=typeof t=="number"&&Number.isFinite(t);$&&(R=`<circle cx="${b(t).toFixed(1)}" cy="${24+16/2}" r="4" fill="none" stroke="var(--primary-text-color, #222)" stroke-width="1.6"><title>${P(S)}: ${P(x(t,r,1))} mol/m\xB2/d</title></circle>`);let C=b(s),j=`${x(s,r,1)} mol/m\xB2/d`,A=$?`<div class="chart-legend"><span class="chart-legend-item"><span class="chart-swatch chart-swatch-dot" style="--swatch: var(--primary-color, #03a9f4);"></span>${P(S)}</span></div>`:"";return`
    <div class="chart-box chart-box-compact">
      <svg class="guide-svg-chart" viewBox="0 0 360 68" role="img" aria-label="${P(a.chart_dli_band_title||"DLI target band")}">
        <clipPath id="dli-bar-clip"><rect x="10" y="24" width="340" height="16" rx="6" /></clipPath>
        <g clip-path="url(#dli-bar-clip)">${y}</g>
        ${f.map(F=>`<text x="${((b(F.from)+b(F.to))/2).toFixed(1)}" y="54" text-anchor="middle" font-size="9" fill="var(--secondary-text-color, #888)">${F.label}</text>`).join("")}
        ${L}
        ${R}
        <line x1="${C.toFixed(1)}" y1="19" x2="${C.toFixed(1)}" y2="42" stroke="var(--primary-text-color, #222)" stroke-width="2" />
        <circle cx="${C.toFixed(1)}" cy="${24+16/2}" r="4.5" fill="var(--primary-color, #03a9f4)" stroke="var(--ha-card-background, var(--card-background-color, #fff))" stroke-width="1.5" />
        <text x="${bt(C,48,312).toFixed(1)}" y="14" text-anchor="middle" font-size="10" font-weight="700" fill="var(--primary-text-color, #222)">${P(j)}</text>
      </svg>
      ${A}
    </div>
  `}function Vr({dayRh:s,nightRh:i,tentAh:t,roomAh:e,sep:r=".",t:a={}}){let d=j=>82-bt(j,0,100)/100*64,h=i>=75?"rgba(244, 67, 54, 0.72)":i>=62?"rgba(255, 152, 0, 0.72)":"rgba(76, 175, 80, 0.72)",g=d(70),b=Math.max(20,t*1.15,e*1.15),f=j=>82-bt(j,0,b)/b*64,y=t-e,L=y>=1?"rgba(76, 175, 80, 0.72)":y>.2?"rgba(255, 152, 0, 0.72)":"rgba(244, 67, 54, 0.72)",S=Math.max(2,82-d(s)),R=Math.max(2,82-d(i)),$=Math.max(2,82-f(t)),C=Math.max(2,82-f(e));return`
    <div class="chart-box chart-box-compact">
      <svg class="guide-svg-chart" viewBox="0 0 360 104" role="img" aria-label="${P(a.chart_night_title||"Night RH spike and absolute humidity")}">
        <line x1="180" y1="8" x2="180" y2="96" stroke="var(--divider-color, rgba(127,127,127,0.22))" stroke-width="1" />
        <text x="90" y="12" text-anchor="middle" font-size="9.5" font-weight="600" fill="var(--secondary-text-color, #888)">${P(a.chart_night_rh_panel||"RH Spike (%)")}</text>
        <line x1="18" y1="${g.toFixed(1)}" x2="164" y2="${g.toFixed(1)}" stroke="rgba(244, 67, 54, 0.7)" stroke-width="1.2" stroke-dasharray="3 2" />
        <text x="164" y="${(g-3).toFixed(1)}" text-anchor="end" font-size="8.5" fill="rgba(244, 67, 54, 0.85)">70%</text>
        <rect x="34" y="${d(s).toFixed(1)}" width="36" height="${S.toFixed(1)}" rx="4" fill="rgba(33, 150, 243, 0.55)" />
        <text x="52" y="${(d(s)-4).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--primary-text-color, #222)">${P(x(s,r,0))}%</text>
        <text x="52" y="96" text-anchor="middle" font-size="9" fill="var(--secondary-text-color, #888)">${P(a.chart_day_short||"Day")}</text>
        <rect x="98" y="${d(i).toFixed(1)}" width="36" height="${R.toFixed(1)}" rx="4" fill="${h}" />
        <text x="116" y="${(d(i)-4).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--primary-text-color, #222)">${P(x(i,r,0))}%</text>
        <text x="116" y="96" text-anchor="middle" font-size="9" fill="var(--secondary-text-color, #888)">${P(a.chart_night_short||"Night")}</text>

        <text x="270" y="12" text-anchor="middle" font-size="9.5" font-weight="600" fill="var(--secondary-text-color, #888)">${P(a.chart_ah_panel||"Abs. Humidity (g/m\xB3)")}</text>
        <rect x="214" y="${f(t).toFixed(1)}" width="36" height="${$.toFixed(1)}" rx="4" fill="rgba(33, 150, 243, 0.55)" />
        <text x="232" y="${(f(t)-4).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--primary-text-color, #222)">${P(x(t,r,1))}</text>
        <text x="232" y="96" text-anchor="middle" font-size="9" fill="var(--secondary-text-color, #888)">${P(a.chart_tent_short||"Tent")}</text>
        <rect x="278" y="${f(e).toFixed(1)}" width="36" height="${C.toFixed(1)}" rx="4" fill="${L}" />
        <text x="296" y="${(f(e)-4).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--primary-text-color, #222)">${P(x(e,r,1))}</text>
        <text x="296" y="96" text-anchor="middle" font-size="9" fill="var(--secondary-text-color, #888)">${P(a.chart_room_short||"Room")}</text>
      </svg>
    </div>
  `}function Zr({substrates:s,lang:i="en",sep:t=".",activeSub:e=null,activeEntries:r=null,liveZones:a=null,t:n={}}){let o=Array.isArray(s)?s:[];if(o.length===0)return"";let l=640,c=30,u=152,d=20,h=14,g=24,b=h+o.length*c+g,f=l-u-d,y=T=>u+bt(T,0,100)/100*f,L=new Set;if(Array.isArray(r)&&r.length>0){for(let T of r)if(Array.isArray(T?.substrates))for(let U of T.substrates)L.add(U)}else e&&L.add(e);let S=Array.isArray(a)?a:[],R=[0,25,50,75,100].map(T=>{let U=y(T).toFixed(1);return`
        <line x1="${U}" y1="${h}" x2="${U}" y2="${b-g}" stroke="var(--divider-color, rgba(127,127,127,0.2))" stroke-width="1" />
        <text x="${U}" y="${b-8}" text-anchor="middle" font-size="9.5" fill="var(--secondary-text-color, #888)">${T}%</text>
      `}).join(""),$=[],C=0,j=o.map((T,U)=>{let V=h+U*c,H=L.has(T.substrate),_=T.names?.[i]||T.names?.en||T.substrate,M=Array.isArray(T.veg_vwc_pct)?T.veg_vwc_pct:[0,0],v=Array.isArray(T.flower_vwc_pct)?T.flower_vwc_pct:[0,0],E=y(M[0]),O=Math.max(4,y(M[1])-E),N=y(v[0]),k=Math.max(4,y(v[1])-N),D=S.filter(B=>B.substrate===T.substrate&&typeof B.vwc=="number"&&Number.isFinite(B.vwc)),K=D.map((B,w)=>{let z=ze(C++),G=B.label||B.name||n.chart_live_marker||"Live";$.push({color:z,label:G,dot:!0});let et=y(B.vwc).toFixed(1),I=D.length>1?(w-(D.length-1)/2)*5:0,Q=(V+c/2+I).toFixed(1);return`<circle cx="${et}" cy="${Q}" r="5" fill="var(--ha-card-background, var(--card-background-color, #fff))" stroke="${z}" stroke-width="2.2"><title>${P(G)}: ${P(x(B.vwc,t,1))}% VWC</title></circle>`}).join("");return`
        ${H?`<rect x="2" y="${V+2}" width="${l-4}" height="${c-4}" rx="6" fill="var(--primary-color, #03a9f4)" fill-opacity="0.09" />`:""}
        <text x="${u-8}" y="${V+18}" text-anchor="end" font-size="10.5" font-weight="${H?"700":"500"}" fill="${H?"var(--primary-text-color, #222)":"var(--secondary-text-color, #666)"}">${P(_)}</text>
        <rect x="${E.toFixed(1)}" y="${V+6}" width="${O.toFixed(1)}" height="8" rx="3" fill="rgba(76, 175, 80, 0.52)" stroke="rgba(56, 142, 60, 0.85)" stroke-width="1"><title>${P(n.chart_vwc_veg||"Veg VWC")}: ${P(x(M[0],t))}\u2013${P(x(M[1],t))}%</title></rect>
        <rect x="${N.toFixed(1)}" y="${V+16}" width="${k.toFixed(1)}" height="8" rx="3" fill="rgba(255, 152, 0, 0.52)" stroke="rgba(230, 126, 0, 0.85)" stroke-width="1"><title>${P(n.chart_vwc_flower||"Flower VWC")}: ${P(x(v[0],t))}\u2013${P(x(v[1],t))}%</title></rect>
        ${K}
      `}).join(""),F=[{color:"rgba(76, 175, 80, 0.72)",label:n.chart_vwc_veg||"Veg VWC"},{color:"rgba(255, 152, 0, 0.72)",label:n.chart_vwc_flower||"Flower VWC"},...$].map(T=>`<span class="chart-legend-item"><span class="chart-swatch ${T.dot?"chart-swatch-dot":""}" style="--swatch: ${T.color};"></span>${P(T.label)}</span>`).join("");return`
    <div class="chart-box">
      <svg class="guide-svg-chart" viewBox="0 0 ${l} ${b}" role="img" aria-label="${P(n.chart_vwc_title||"Substrate VWC corridors")}">
        ${R}
        ${j}
      </svg>
      <div class="chart-legend">${F}</div>
    </div>
  `}var Oe=["dli","vpd","night","ec"];function Yr({loc:s,calcKind:i,inputs:t,activeCtx:e,hasLive:r,calcDirty:a,live:n,callbacks:o}){let l=s.ui,c=jr(t,s,e),{sep:u,isRev:d,metrics:h,mix:g}=c,b=e?.name||null,f=Oe.includes(i)?i:"dli",y=$=>C=>{let j=C.target;if(!j)return;let A=Number(j.value);Number.isFinite(A)&&o.onSliderInput($,A)},L=e?.name?` (${e.name})`:"",S=[{key:"dli",label:l.calc_tabs?.dli||"\u2600\uFE0F PPFD \u2194 DLI"},{key:"vpd",label:l.calc_tabs?.vpd||"\u{1F321}\uFE0F Leaf VPD & Dew Point"},{key:"night",label:l.calc_tabs?.night||"\u{1F319} Night-Spike & Intake"},{key:"ec",label:l.calc_tabs?.ec||"\u{1F4A7} EC / PPM & RO Mix"}],R;if(f==="dli"){let $=qr({dli:c.dli,targetBand:e?.targets?.dli,liveDli:n?.dli,tentName:b,sep:u,t:l});R=p`
      <div class="panel-card calc-single-panel" data-calc-panel="dli">
        <div class="targets-bar">
          <div class="panel-title" style="margin-bottom: 0;">${l.calc_dli_title}</div>
          <div class="preset-row" style="margin-bottom: 0;">
            <button
              type="button"
              class="mini-btn ${d?"":"active"}"
              aria-pressed=${d?"false":"true"}
              data-dlimode="ppfd_to_dli"
              @click=${()=>o.onSelectDliMode("ppfd_to_dli")}
            >
              ${l.calc_mode_ppfd}
            </button>
            <button
              type="button"
              class="mini-btn ${d?"active":""}"
              aria-pressed=${d?"true":"false"}
              data-dlimode="dli_to_ppfd"
              @click=${()=>o.onSelectDliMode("dli_to_ppfd")}
            >
              ${l.calc_mode_dli}
            </button>
          </div>
        </div>
        <div class="calc-split">
          <div class="calc-controls">
            <div class="preset-row">
              ${[12,18,20].map(C=>{let j=C===12?l.calc_preset_12:C===18?l.calc_preset_18:l.calc_preset_20;return p`
                  <button
                    type="button"
                    class="mini-btn ${t.hours===C?"active":""}"
                    aria-pressed=${t.hours===C?"true":"false"}
                    data-hours=${C}
                    @click=${()=>o.onSelectHoursPreset(C)}
                  >
                    ${j}
                  </button>
                `})}
            </div>
            ${d?p`
                  <label class="slider-row" for="in-target-dli">
                    <span>${l.calc_target_dli}</span>
                    <strong id="out-target-dli">
                      ${x(t.targetDli,u,0)} mol/m²/d
                    </strong>
                  </label>
                  <input
                    id="in-target-dli"
                    type="range"
                    min="10"
                    max="60"
                    step="1"
                    .value=${String(t.targetDli)}
                    @input=${y("targetDli")}
                  />
                `:p`
                  <label class="slider-row" for="in-ppfd">
                    <span>${l.calc_ppfd}</span>
                    <strong id="out-ppfd">${t.ppfd}</strong>
                  </label>
                  <input
                    id="in-ppfd"
                    type="range"
                    min="100"
                    max="1400"
                    step="10"
                    .value=${String(t.ppfd)}
                    @input=${y("ppfd")}
                  />
                `}
            <label class="slider-row" for="in-hours">
              <span>${l.calc_hours}</span>
              <strong id="out-hours">${x(t.hours,u)} h</strong>
            </label>
            <input
              id="in-hours"
              type="range"
              min="6"
              max="24"
              step="1"
              .value=${String(t.hours)}
              @input=${y("hours")}
            />
            <div class="metric-grid">
              <div class="metric-tile">
                <div class="metric-label">${d?l.calc_req_ppfd:l.calc_dli_out}</div>
                <div class="metric-value" id="out-dli">
                  ${d?p`${c.effPpfd} <small>µmol/m²/s</small>`:p`${x(c.dli,u,1)} <small>mol/m²/d</small>`}
                </div>
              </div>
              <div class="metric-tile">
                <div class="metric-label">${l.calc_lux_est}</div>
                <div class="metric-value" id="out-lux">${c.luxStr} <small>lx</small></div>
              </div>
            </div>
            <div class="status-row">
              <span id="out-dli-badge" class="badge ${c.dliState.cls}">
                ${c.dliState.text}
              </span>
              ${c.dliTentBadge?p`<span id="out-dli-tent-badge" class="badge ${c.dliTentBadge.cls}">
                    ${c.dliTentBadge.text}
                  </span>`:m}
            </div>
          </div>
          <div class="calc-visual" data-chart-slot="dli">${_t($)}</div>
        </div>
      </div>
    `}else if(f==="vpd"){let $=Wr({airTemp:t.airTemp,rh:t.rh,leafOffset:t.leafOffset,sep:u,live:n,tentName:b,t:l});R=p`
      <div class="panel-card calc-single-panel" data-calc-panel="vpd">
        <div class="panel-title">${l.calc_vpd_title}</div>
        <div class="calc-split">
          <div class="calc-controls">
            <label class="slider-row" for="in-air-temp">
              <span>${l.calc_air_temp}</span>
              <strong id="out-air-temp">${x(t.airTemp,u,1)} °C</strong>
            </label>
            <input
              id="in-air-temp"
              type="range"
              min="14"
              max="34"
              step="0.5"
              .value=${String(t.airTemp)}
              @input=${y("airTemp")}
            />
            <label class="slider-row" for="in-rh">
              <span>${l.calc_rh}</span>
              <strong id="out-rh">${t.rh}%</strong>
            </label>
            <input
              id="in-rh"
              type="range"
              min="30"
              max="85"
              step="1"
              .value=${String(t.rh)}
              @input=${y("rh")}
            />
            <label class="slider-row" for="in-leaf-offset">
              <span>${l.calc_leaf_offset}</span>
              <strong id="out-leaf-offset">
                ${t.leafOffset>0?"+":""}${x(t.leafOffset,u,1)} °C
              </strong>
            </label>
            <input
              id="in-leaf-offset"
              type="range"
              min="-3"
              max="1"
              step="0.5"
              .value=${String(t.leafOffset)}
              @input=${y("leafOffset")}
            />
            <div class="metric-grid">
              <div class="metric-tile">
                <div class="metric-label">${l.calc_leaf_vpd}</div>
                <div class="metric-value" id="out-vpd">
                  ${x(h.leafVpd,u,2)} <small>kPa</small>
                </div>
              </div>
              <div class="metric-tile">
                <div class="metric-label">${l.calc_leaf_temp}</div>
                <div class="metric-value" id="out-leaf-temp">
                  ${x(h.leafTempC,u,1)} <small>°C</small>
                </div>
              </div>
              <div class="metric-tile">
                <div class="metric-label">${l.calc_dew_point}</div>
                <div class="metric-value" id="out-dp">
                  ${x(h.dewPointC,u,1)} <small>°C</small>
                </div>
              </div>
              <div class="metric-tile">
                <div class="metric-label">${l.calc_dp_spread}</div>
                <div class="metric-value" id="out-spread">
                  ${x(h.spreadC,u,1)} <small>°C</small>
                </div>
              </div>
            </div>
            <div class="status-row">
              <span id="out-vpd-badge" class="badge ${c.vpdState.cls}">
                ${c.vpdState.text}
              </span>
              <span id="out-mold-badge" class="badge ${c.moldState.cls}">
                ${c.moldState.text}
              </span>
              ${c.vpdTentBadge?p`<span id="out-vpd-tent-badge" class="badge ${c.vpdTentBadge.cls}">
                    ${c.vpdTentBadge.text}
                  </span>`:m}
            </div>
          </div>
          <div class="calc-visual" data-chart-slot="vpd">${_t($)}</div>
        </div>
      </div>
    `}else if(f==="night"){let $=Vr({dayRh:t.rh,nightRh:c.nightRh,tentAh:c.tentAh,roomAh:c.roomAh,sep:u,t:l});R=p`
      <div class="panel-card calc-single-panel" data-calc-panel="night">
        <div class="panel-title">${l.calc_night_title}</div>
        <div class="calc-split">
          <div class="calc-controls">
            <label class="slider-row" for="in-night-temp">
              <span>${l.calc_night_temp}</span>
              <strong id="out-night-temp">${x(t.nightTemp,u,1)} °C</strong>
            </label>
            <input
              id="in-night-temp"
              type="range"
              min="14"
              max="26"
              step="0.5"
              .value=${String(t.nightTemp)}
              @input=${y("nightTemp")}
            />
            <label class="slider-row" for="in-room-temp">
              <span>${l.calc_room_temp}</span>
              <strong id="out-room-temp">${x(t.roomTemp,u,1)} °C</strong>
            </label>
            <input
              id="in-room-temp"
              type="range"
              min="12"
              max="30"
              step="0.5"
              .value=${String(t.roomTemp)}
              @input=${y("roomTemp")}
            />
            <label class="slider-row" for="in-room-rh">
              <span>${l.calc_room_rh}</span>
              <strong id="out-room-rh">${t.roomRh}%</strong>
            </label>
            <input
              id="in-room-rh"
              type="range"
              min="25"
              max="85"
              step="1"
              .value=${String(t.roomRh)}
              @input=${y("roomRh")}
            />
            <div class="metric-grid">
              <div class="metric-tile">
                <div class="metric-label">${l.calc_night_rh_out}</div>
                <div class="metric-value" id="out-night-rh">
                  ${x(c.nightRh,u,1)} <small>%</small>
                </div>
              </div>
              <div class="metric-tile">
                <div class="metric-label">${l.calc_delta_ah}</div>
                <div class="metric-value" id="out-delta-ah">
                  ${c.deltaAh>=0?"+":""}${x(c.deltaAh,u,1)}
                  <small>g/m³</small>
                </div>
              </div>
              <div class="metric-tile">
                <div class="metric-label">${l.calc_tent_ah}</div>
                <div class="metric-value" id="out-tent-ah">
                  ${x(c.tentAh,u,1)} <small>g/m³</small>
                </div>
              </div>
              <div class="metric-tile">
                <div class="metric-label">${l.calc_room_ah}</div>
                <div class="metric-value" id="out-room-ah">
                  ${x(c.roomAh,u,1)} <small>g/m³</small>
                </div>
              </div>
            </div>
            <div class="status-row">
              <span id="out-night-badge" class="badge ${c.nightState.cls}">
                ${c.nightState.text}
              </span>
              <span id="out-intake-badge" class="badge ${c.intakeState.cls}">
                ${c.intakeState.text}
              </span>
            </div>
          </div>
          <div class="calc-visual" data-chart-slot="night">${_t($)}</div>
        </div>
      </div>
    `}else{let $=Math.max(0,Math.min(100,Math.round(g.tapPct))),C=Math.max(0,100-$);R=p`
      <div class="panel-card calc-single-panel" data-calc-panel="ec">
        <div class="panel-title">${l.calc_ec_title}</div>
        <div class="calc-split">
          <div class="calc-controls">
            <div class="result-subhead" style="margin-top: 0;">
              ${l.calc_ec_ppm_heading||"EC \u2194 PPM Converter"}
            </div>
            <label class="slider-row" for="in-ec">
              <span>${l.calc_ec_in}</span>
              <strong id="out-ec">${x(t.ecVal,u,2)} mS/cm</strong>
            </label>
            <input
              id="in-ec"
              type="range"
              min="0"
              max="3.2"
              step="0.05"
              .value=${String(t.ecVal)}
              @input=${y("ecVal")}
            />
            <div
              class="metric-grid"
              style="grid-template-columns: repeat(3, minmax(0, 1fr));"
            >
              <div class="metric-tile">
                <div class="metric-label">PPM 500</div>
                <div class="metric-value" id="out-ppm-500">${c.ppm500}</div>
              </div>
              <div class="metric-tile">
                <div class="metric-label">PPM 640</div>
                <div class="metric-value" id="out-ppm-640">${c.ppm640}</div>
              </div>
              <div class="metric-tile">
                <div class="metric-label">PPM 700</div>
                <div class="metric-value" id="out-ppm-700">${c.ppm700}</div>
              </div>
            </div>
          </div>
          <div class="calc-visual">
            <div class="result-subhead" style="margin-top: 0;">
              ${l.calc_ec_mix_heading||"Tap / RO Water Mix"}
            </div>
            <label class="slider-row" for="in-tap-ec">
              <span>${l.calc_tap_ec}</span>
              <strong id="out-tap-ec">${x(t.tapEc,u,2)} mS/cm</strong>
            </label>
            <input
              id="in-tap-ec"
              type="range"
              min="0.1"
              max="1.5"
              step="0.05"
              .value=${String(t.tapEc)}
              @input=${y("tapEc")}
            />
            <label class="slider-row" for="in-base-ec">
              <span>${l.calc_base_ec}</span>
              <strong id="out-base-ec">${x(t.baseEc,u,2)} mS/cm</strong>
            </label>
            <input
              id="in-base-ec"
              type="range"
              min="0.05"
              max="0.8"
              step="0.05"
              .value=${String(t.baseEc)}
              @input=${y("baseEc")}
            />
            <label class="slider-row" for="in-mix-l">
              <span>${l.calc_volume_l}</span>
              <strong id="out-mix-l">${t.mixLiters} L</strong>
            </label>
            <input
              id="in-mix-l"
              type="range"
              min="1"
              max="100"
              step="1"
              .value=${String(t.mixLiters)}
              @input=${y("mixLiters")}
            />
            <div class="mix-ratio-bar" aria-hidden="true">
              <div class="mix-seg-tap" style=${`width: ${$}%`}>
                ${$>=18?`${$}%`:""}
              </div>
              <div class="mix-seg-ro" style=${`width: ${C}%`}>
                ${C>=18?`${C}%`:""}
              </div>
            </div>
            <div class="metric-grid">
              <div class="metric-tile">
                <div class="metric-label">${l.calc_tap_out}</div>
                <div class="metric-value" id="out-tap-l">
                  ${x(g.tapL,u,1)} <small>L</small>
                </div>
              </div>
              <div class="metric-tile">
                <div class="metric-label">${l.calc_ro_out}</div>
                <div class="metric-value" id="out-ro-l">
                  ${x(g.roL,u,1)} <small>L</small>
                </div>
              </div>
            </div>
            <div class="status-row">
              <span id="out-mix-badge" class="badge badge-ok">${c.mixNote}</span>
            </div>
          </div>
        </div>
      </div>
    `}return p`
    <div class="calc-toolbar" data-calc-toolbar>
      <div class="calc-subnav" role="group" aria-label=${l.tabs.calculators||"Calculators"}>
        ${S.map($=>p`
            <button
              type="button"
              class="pill ${f===$.key?"active":""}"
              aria-pressed=${f===$.key?"true":"false"}
              data-calc=${$.key}
              @click=${()=>o.onSelectCalcKind($.key)}
            >
              ${$.label}
            </button>
          `)}
      </div>
      ${r&&a?p`
            <button
              type="button"
              class="mini-btn"
              id="btn-reset-live"
              @click=${()=>o.onResetLive()}
            >
              ↺ ${l.calc_reset_live||"Reset to live values"}${L}
            </button>
          `:m}
    </div>
    ${R}
  `}function Jr(s){return s.toLowerCase().replace(/[-–—_/\u00a0]+/g," ").replace(/\s+/g," ").trim()}function Qr(s){return s.replace(/ä/g,"ae").replace(/ö/g,"oe").replace(/ü/g,"ue").replace(/ß/g,"ss").normalize("NFD").replace(/[\u0300-\u036f]/g,"")}function Xr(s){return s.normalize("NFD").replace(/[\u0300-\u036f]/g,"")}function ce(s,i){let t=Jr(i);if(!t)return!0;let e=Jr(s);if(e.includes(t))return!0;let r=Qr(t);if(Qr(e).includes(r))return!0;let a=Xr(t);return Xr(e).includes(a)}function ti(s){let i=Array.isArray(s.glossary)?s.glossary:[],t=new Set,e=[];for(let r of i)r.cat&&!t.has(r.cat)&&(t.add(r.cat),e.push(r.cat));return e}function La(s,i){let t=i||"en";return[...s].sort((e,r)=>e.term.localeCompare(r.term,t,{sensitivity:"base"}))}function Aa({loc:s,handbookMode:i,search:t,glossaryCategoryIdx:e=null}){if(i==="glossary"){let n=Array.isArray(s.glossary)?s.glossary:[],o=ti(s),l=e!==null&&e>=0&&e<o.length?o[e]:null;return{matched:n.filter(u=>l&&u.cat!==l?!1:ce([u.term,u.def,u.cat].join(" "),t)).length,total:n.length}}let r=Array.isArray(s.chapters)?s.chapters:[];return{matched:r.filter(n=>ce([n.num,n.title,n.keywords||"",...n.points||[]].join(" "),t)).length,total:r.length}}function ei({loc:s,handbookMode:i,search:t,glossaryCategoryIdx:e,docsUrl:r,callbacks:a}){let n=s.ui,o=i==="glossary",l=Array.isArray(s.chapters)?s.chapters:[],c=Array.isArray(s.glossary)?s.glossary:[],u=ti(s),d=e!==null&&e>=0&&e<u.length?e:null,h=d!==null?u[d]:null,g=o?n.glossary_search_placeholder.replace("{count}",String(c.length)):n.search_placeholder,b=n.hb_chapters.replace("{count}",String(l.length)),f=n.hb_glossary.replace("{count}",String(c.length)),y=s.glossary_file||"glossary.md",L=Aa({loc:s,handbookMode:i,search:t,glossaryCategoryIdx:d}),S;if(o){let $=La(c,s.number_locale).filter(C=>h&&C.cat!==h?!1:ce([C.term,C.def,C.cat].join(" "),t));S=$.length>0?$.map(C=>p`
              <article class="glossary-row" data-glossary-term=${C.term}>
                <div class="glossary-row-head">
                  <div class="glossary-row-title">
                    <strong class="glossary-term">${C.term}</strong>
                    <span class="badge badge-soft">${C.cat}</span>
                  </div>
                  <a
                    class="link-btn glossary-row-link"
                    href=${r(C.file)}
                    target="_blank"
                    rel="noopener noreferrer"
                    >${n.read_chapter} ↗</a
                  >
                </div>
                <p class="glossary-def">${C.def}</p>
              </article>
            `):p`<p class="hint" style="padding: 10px 0;">${n.no_glossary_matches}</p>`}else{let R=l.filter($=>ce([$.num,$.title,$.keywords||"",...$.points||[]].join(" "),t));S=R.length>0?R.map($=>p`
              <article class="chapter-row" data-chapter-num=${$.num}>
                <div class="chapter-head">
                  <span class="chapter-head-title">
                    <span class="chapter-num">${$.num}</span>
                    <strong>${$.title}</strong>
                  </span>
                  <a
                    class="link-btn"
                    href=${r($.file)}
                    target="_blank"
                    rel="noopener noreferrer"
                    >${n.read_chapter} ↗</a
                  >
                </div>
                <ul class="clean-list chapter-points">
                  ${($.points||[]).map(C=>p`<li>${C}</li>`)}
                </ul>
              </article>
            `):p`<p class="hint" style="padding: 10px 0;">${n.no_matches}</p>`}return p`
    <div class="section-block">
      <div class="pill-row" style="margin-bottom: 10px;">
        <button
          type="button"
          class="pill ${o?"":"active"}"
          aria-pressed=${o?"false":"true"}
          data-hbmode="chapters"
          @click=${()=>a.onSelectHandbookMode("chapters")}
        >
          ${b}
        </button>
        <button
          type="button"
          class="pill ${o?"active":""}"
          aria-pressed=${o?"true":"false"}
          data-hbmode="glossary"
          @click=${()=>a.onSelectHandbookMode("glossary")}
        >
          ${f}
        </button>
      </div>
      <div class="search-bar-row">
        <input
          id="in-search"
          class="search-input"
          type="search"
          aria-label=${g}
          placeholder=${g}
          .value=${t}
          @input=${R=>{let $=R.target;$&&a.onSearchInput($.value)}}
        />
        <span class="search-count" data-search-count aria-live="polite">
          ${L.matched} / ${L.total}
        </span>
      </div>
      ${o&&u.length>1?p`
            <div
              class="glossary-cat-pills"
              role="group"
              aria-label=${n.hb_glossary.replace("{count}",String(c.length))}
            >
              <button
                type="button"
                class="mini-btn ${d===null?"active":""}"
                aria-pressed=${d===null?"true":"false"}
                data-glossary-cat="all"
                @click=${()=>a.onSelectGlossaryCategory(null)}
              >
                ${n.glossary_cat_all||"All"}
              </button>
              ${u.map((R,$)=>p`
                  <button
                    type="button"
                    class="mini-btn ${d===$?"active":""}"
                    aria-pressed=${d===$?"true":"false"}
                    data-glossary-cat=${String($)}
                    @click=${()=>a.onSelectGlossaryCategory($)}
                  >
                    ${R}
                  </button>
                `)}
            </div>
          `:m}
      <div class="chapter-list" data-search-results>${S}</div>
      ${o?p`
            <p class="hint" style="margin-top: 12px;">
              <a
                class="link-btn"
                href=${r(y)}
                target="_blank"
                rel="noopener noreferrer"
                >${n.open_glossary} ↗</a
              >
            </p>
          `:m}
    </div>
  `}var Jt=class extends Mt{};Jt.directiveName="unsafeSVG",Jt.resultType=2;var Ke=le(Jt);var Ra=["M60 74 C56 64 53 56 51 50 L54 48 L50 40 L54 38 L52 30 L56 28 L55 21 L58 19 L60 11 L62 19 L65 21 L64 28 L68 30 L66 38 L70 40 L66 48 L69 50 C67 56 64 64 60 74 Z","M58 74 C49 66 42 58 37 52 L40 50 L33 43 L36 41 L29 34 L32 32 L26 28 L21 24 L29 26 L31 23 L37 29 L39 27 L45 34 L47 32 L52 42 L54 41 C56 50 58 62 58 74 Z","M62 74 C71 66 78 58 83 52 L80 50 L87 43 L84 41 L91 34 L88 32 L94 28 L99 24 L91 26 L89 23 L83 29 L81 27 L75 34 L73 32 L68 42 L66 41 C64 50 62 62 62 74 Z","M57 75 C46 74 36 71 28 67 L30 65 L22 62 L24 59 L17 57 L11 53 L19 53 L21 51 L29 53 L31 51 L39 55 L41 53 C48 58 53 66 57 75 Z","M63 75 C74 74 84 71 92 67 L90 65 L98 62 L96 59 L103 57 L109 53 L101 53 L99 51 L91 53 L89 51 L81 55 L79 53 C72 58 67 66 63 75 Z"],Ea=["M60 73 Q60 44 60 15","M58 73 Q42 51 24 27","M62 73 Q78 51 96 27","M57 74 Q36 65 15 54","M63 74 Q84 65 105 54"],ja=["M60 58 L54 51 M60 58 L66 51","M60 47 L53 40 M60 47 L67 40","M60 36 L55 30 M60 36 L65 30","M60 26 L57 21 M60 26 L63 21","M47 58 L39 54 M47 58 L46 49","M39 47 L31 44 M39 47 L38 38","M31 36 L26 34 M31 36 L32 30","M73 58 L81 54 M73 58 L74 49","M81 47 L89 44 M81 47 L82 38","M89 36 L94 34 M89 36 L88 30","M41 66 L34 66 M41 66 L38 60","M28 60 L22 60 M28 60 L26 55","M79 66 L86 66 M79 66 L82 60","M92 60 L98 60 M92 60 L94 55"];function nt(s){let i=s.veinWidth??1.25,t=s.lateralWidth??.65,e=s.lateralOpacity??.68,r=s.petioleColor??s.stroke,a=s.defs?`<defs>${s.defs}</defs>`:"",n=Ra.map(c=>`<path d="${c}" fill="${s.fill}" stroke="${s.stroke}" stroke-width="1.15" stroke-linejoin="round"/>`).join(""),o=Ea.map(c=>`<path d="${c}" stroke="${s.veinColor}" stroke-width="${i}" stroke-linecap="round" fill="none"/>`).join(""),l=ja.map(c=>`<path d="${c}" stroke="${s.veinColor}" stroke-width="${t}" stroke-linecap="round" fill="none" opacity="${e}"/>`).join("");return`${a}${s.underlay??""}<path d="M60 73 Q60.5 83 59.5 91" stroke="${r}" stroke-width="2.5" stroke-linecap="round" fill="none"/>${n}${o}${l}${s.extra??""}`}function ri(s){let i="#2e9e5b",t="rgba(46, 158, 91, 0.22)",e="#7b8d81",r=s==="lower"||s==="whole"?i:e,a=s==="upper"||s==="whole"?i:e,n=s==="flowers"||s==="whole"?"#d99b26":e,o=s==="whole"?i:e,l="";return s==="lower"?l=`<ellipse cx="24" cy="40" rx="20" ry="7.5" fill="${t}"/>`:s==="upper"?l=`<ellipse cx="24" cy="24" rx="18" ry="7" fill="${t}"/>`:s==="flowers"?l='<ellipse cx="24" cy="11.5" rx="9" ry="9" fill="rgba(217, 155, 38, 0.24)"/>':s==="whole"&&(l=`<ellipse cx="24" cy="28" rx="20" ry="22" fill="${t}"/>`),`
    <svg class="zone-svg" viewBox="0 0 48 64" width="44" height="58" aria-hidden="true">
      ${l}
      <path d="M13 51 L15.5 61 H32.5 L35 51 Z" fill="none" stroke="${e}" stroke-width="1.5" stroke-linejoin="round"/>
      <line x1="11.5" y1="51" x2="36.5" y2="51" stroke="${e}" stroke-width="1.7" stroke-linecap="round"/>
      <path d="M24 51 L24 14" stroke="${o}" stroke-width="2" stroke-linecap="round"/>
      <path d="M24 39 L15 34 M24 39 L33 34 M24 25 L16 21 M24 25 L32 21" stroke="${o}" stroke-width="1.2" stroke-linecap="round"/>
      <path d="M24 4 C27 7 29.5 11 28 16 C26.5 18 21.5 18 20 16 C18.5 11 21 7 24 4 Z" fill="${n}" opacity="0.95"/>
      <path d="M21 13 C18 11 17 13 19 16 M27 13 C30 11 31 13 29 16" stroke="${n}" stroke-width="1.3" stroke-linecap="round" fill="none"/>
      <path d="M23 24 C15 19 10 20 7 24 L11 25 L9 27 C14 27 19 26 23 24 Z" fill="${a}"/>
      <path d="M25 24 C33 19 38 20 41 24 L37 25 L39 27 C34 27 29 26 25 24 Z" fill="${a}"/>
      <path d="M23 39 C13 34 8 36 4 41 L9 41.5 L7 44 C13 44 19 42 23 39 Z" fill="${r}"/>
      <path d="M25 39 C35 34 40 36 44 41 L39 41.5 L41 44 C35 44 29 42 25 39 Z" fill="${r}"/>
      ${s==="pests"?`<circle cx="32" cy="34" r="9.5" fill="rgba(217, 83, 79, 0.14)" stroke="#d9534f" stroke-width="1.5"/>
         <line x1="39" y1="41" x2="45" y2="47" stroke="#d9534f" stroke-width="2.2" stroke-linecap="round"/>
         <circle cx="30" cy="32" r="1.4" fill="#d9534f"/>
         <circle cx="35" cy="36" r="1.2" fill="#d9534f"/>
         <circle cx="29" cy="37" r="1" fill="#d9534f"/>`:""}
    </svg>
  `}function ii(s){let i=`fg-${s}`,t="";switch(s){case"n_def":t=nt({defs:`<radialGradient id="${i}-bg" cx="50%" cy="76%" r="72%">
          <stop offset="0%" stop-color="#a8ba45"/>
          <stop offset="55%" stop-color="#d8cd4e"/>
          <stop offset="100%" stop-color="#efe06a"/>
        </radialGradient>`,fill:`url(#${i}-bg)`,stroke:"#8c8427",veinColor:"#a89f36",veinWidth:1.15});break;case"mg_def":t=nt({defs:`<radialGradient id="${i}-bg" cx="50%" cy="68%" r="68%">
          <stop offset="0%" stop-color="#87b848"/>
          <stop offset="48%" stop-color="#dfc443"/>
          <stop offset="100%" stop-color="#e5b835"/>
        </radialGradient>`,fill:`url(#${i}-bg)`,stroke:"#296935",veinColor:"#1d6b2f",veinWidth:2.05,lateralWidth:1.1,lateralOpacity:.92});break;case"k_def":t=nt({defs:`<radialGradient id="${i}-bg" cx="50%" cy="64%" r="62%">
          <stop offset="0%" stop-color="#3c8e4b"/>
          <stop offset="68%" stop-color="#589f52"/>
          <stop offset="86%" stop-color="#d49635"/>
          <stop offset="100%" stop-color="#b84a1c"/>
        </radialGradient>`,fill:`url(#${i}-bg)`,stroke:"#8f3714",veinColor:"#286432",petioleColor:"#316939",extra:'<path d="M51 50 L54 48 L50 40 L54 38 L52 30 L56 28 L55 21 L58 19 L60 11 L62 19 L65 21 L64 28 L68 30 L66 38 L70 40 L66 48 L69 50 M29 34 L26 28 L21 24 L29 26 L31 23 M91 34 L94 28 L99 24 L91 26 L89 23 M17 57 L11 53 L19 53 M103 57 L109 53 L101 53" stroke="#9e3d14" stroke-width="2.1" stroke-linejoin="round" stroke-linecap="round" fill="none"/>'});break;case"p_def":t=nt({defs:`<linearGradient id="${i}-bg" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#225247"/>
          <stop offset="55%" stop-color="#2b6152"/>
          <stop offset="100%" stop-color="#1e4942"/>
        </linearGradient>`,fill:`url(#${i}-bg)`,stroke:"#183832",veinColor:"#48375c",petioleColor:"#6d3b6e",extra:'<g opacity="0.82"><ellipse cx="59" cy="39" rx="5.5" ry="7.5" fill="#6f3e73"/><ellipse cx="42" cy="49" rx="5" ry="3.8" fill="#7c4738"/><ellipse cx="77" cy="48" rx="5.2" ry="3.8" fill="#6f3e73"/><ellipse cx="32" cy="60" rx="4" ry="2.8" fill="#5e3263"/><ellipse cx="86" cy="59" rx="4.2" ry="2.8" fill="#7c4738"/></g>'});break;case"ca_def":t=nt({defs:`<linearGradient id="${i}-bg" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stop-color="#53a458"/>
          <stop offset="100%" stop-color="#3c8646"/>
        </linearGradient>`,fill:`url(#${i}-bg)`,stroke:"#265c2e",veinColor:"#2d6d37",extra:'<g><circle cx="57" cy="33" r="4.1" fill="#d9c64a" opacity="0.55"/><circle cx="57" cy="33" r="2.7" fill="#8f3816"/><circle cx="63" cy="46" r="3.6" fill="#d9c64a" opacity="0.5"/><circle cx="63" cy="46" r="2.3" fill="#7d2f12"/><circle cx="42" cy="47" r="3.8" fill="#d9c64a" opacity="0.5"/><circle cx="42" cy="47" r="2.5" fill="#993e1a"/><circle cx="77" cy="43" r="3.5" fill="#d9c64a" opacity="0.5"/><circle cx="77" cy="43" r="2.2" fill="#8f3816"/><circle cx="30" cy="59" r="3.1" fill="#d9c64a" opacity="0.5"/><circle cx="30" cy="59" r="2.0" fill="#7d2f12"/><circle cx="88" cy="58" r="3.2" fill="#d9c64a" opacity="0.5"/><circle cx="88" cy="58" r="2.1" fill="#943b18"/></g>'});break;case"fe_lock":t=nt({defs:`<radialGradient id="${i}-bg" cx="50%" cy="62%" r="62%">
          <stop offset="0%" stop-color="#f7ea59"/>
          <stop offset="70%" stop-color="#f2dd46"/>
          <stop offset="100%" stop-color="#e3ca36"/>
        </radialGradient>`,fill:`url(#${i}-bg)`,stroke:"#1d6b2d",veinColor:"#146627",veinWidth:2.15,lateralWidth:1.2,lateralOpacity:.95});break;case"s_def":t=nt({defs:`<radialGradient id="${i}-bg" cx="50%" cy="74%" r="68%">
          <stop offset="0%" stop-color="#f0ec65"/>
          <stop offset="52%" stop-color="#d2e45c"/>
          <stop offset="100%" stop-color="#8ec458"/>
        </radialGradient>`,fill:`url(#${i}-bg)`,stroke:"#6f8f2d",veinColor:"#a2b842",veinWidth:1.1});break;case"ph_fluct":t=nt({defs:`<linearGradient id="${i}-bg" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#5da357"/>
          <stop offset="100%" stop-color="#428246"/>
        </linearGradient>`,fill:`url(#${i}-bg)`,stroke:"#2d5c30",veinColor:"#2c6132",extra:'<path d="M55 26 Q64 29 63 42 Q54 39 55 26 Z" fill="#e0b234" opacity="0.9"/><path d="M38 42 Q49 41 47 51 Q37 51 38 42 Z" fill="#9c451d" opacity="0.85"/><path d="M72 41 Q84 39 83 50 Q72 52 72 41 Z" fill="#e0b234" opacity="0.88"/><circle cx="62" cy="54" r="3.4" fill="#823716" opacity="0.88"/><path d="M22 57 Q31 54 32 62 Q24 64 22 57 Z" fill="#c77a28" opacity="0.85"/>'});break;case"ec_burn":t=nt({defs:`<linearGradient id="${i}-bg" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stop-color="#3c8f49"/>
          <stop offset="100%" stop-color="#2c7539"/>
        </linearGradient>`,fill:`url(#${i}-bg)`,stroke:"#1f5428",veinColor:"#266330",extra:'<g><path d="M57.5 20 L60 11 L62.5 20 Z" fill="#d9b23a"/><path d="M58.4 17.5 L60 11 L61.6 17.5 Z" fill="#7c2f10"/><path d="M27 29 L21 24 L29 25 Z" fill="#d9b23a"/><path d="M25.5 27.5 L21 24 L27.5 25 Z" fill="#7c2f10"/><path d="M93 29 L99 24 L91 25 Z" fill="#d9b23a"/><path d="M94.5 27.5 L99 24 L92.5 25 Z" fill="#7c2f10"/><path d="M18 56 L11 53 L19 52.5 Z" fill="#7c2f10"/><path d="M102 56 L109 53 L101 52.5 Z" fill="#7c2f10"/></g>'});break;case"pm":t=nt({defs:`<radialGradient id="${i}-pm" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stop-color="#ffffff" stop-opacity="0.96"/>
          <stop offset="62%" stop-color="#ecf2ed" stop-opacity="0.85"/>
          <stop offset="100%" stop-color="#dce6de" stop-opacity="0"/>
        </radialGradient>`,fill:"#428b4d",stroke:"#23542b",veinColor:"#2a6333",extra:`<g><ellipse cx="59" cy="36" rx="9" ry="6.8" fill="url(#${i}-pm)"/><ellipse cx="44" cy="49" rx="8" ry="5.6" fill="url(#${i}-pm)"/><ellipse cx="77" cy="46" rx="8.5" ry="5.8" fill="url(#${i}-pm)"/><ellipse cx="30" cy="59" rx="6" ry="4" fill="url(#${i}-pm)"/><circle cx="59" cy="36" r="2.2" fill="#f7faf7"/><circle cx="77" cy="46" r="1.8" fill="#f7faf7"/></g>`});break;case"mites":t=nt({fill:"#468d4f",stroke:"#24572c",veinColor:"#2c6634",extra:`<g fill="#f5e678"><circle cx="57" cy="27" r="1.1"/><circle cx="62" cy="31" r="1.2"/><circle cx="58" cy="36" r="1.0"/><circle cx="63" cy="41" r="1.1"/><circle cx="44" cy="43" r="1.1"/><circle cx="48" cy="48" r="1.2"/><circle cx="41" cy="49" r="1.0"/><circle cx="74" cy="43" r="1.1"/><circle cx="79" cy="48" r="1.2"/><circle cx="73" cy="51" r="1.0"/><circle cx="32" cy="58" r="1.1"/><circle cx="87" cy="58" r="1.1"/></g>
        <g stroke="#e6f0e9" stroke-width="0.75" opacity="0.86" fill="none"><path d="M46 62 Q60 56 74 62"/><path d="M48 66 Q60 61 72 66"/><path d="M51 56 L69 68 M69 56 L51 68"/></g>
        <g transform="translate(86, 14)"><circle cx="12" cy="12" r="10" fill="#f4f8f4" stroke="#2c6b36" stroke-width="1.3"/><ellipse cx="12" cy="12.5" rx="3.2" ry="4" fill="#c97228"/><circle cx="10.8" cy="11.5" r="0.9" fill="#4f290d"/><circle cx="13.2" cy="11.5" r="0.9" fill="#4f290d"/><path d="M9 10 L6 8 M9 12 L5.5 12 M9 14 L6 16 M15 10 L18 8 M15 12 L18.5 12 M15 14 L18 16" stroke="#7d4416" stroke-width="0.9" stroke-linecap="round"/></g>`});break;case"thrips":t=nt({fill:"#438c4d",stroke:"#22542a",veinColor:"#2a6432",extra:`<path d="M56 26 Q63 32 58 41 Q64 47 59 55 M37 44 Q46 47 48 56 M76 41 Q82 47 74 56" stroke="#dce6ed" stroke-width="3.4" stroke-linecap="round" fill="none" opacity="0.88"/>
        <g fill="#1c2226"><circle cx="59" cy="31" r="1.0"/><circle cx="61" cy="44" r="1.1"/><circle cx="58" cy="52" r="0.9"/><circle cx="44" cy="49" r="1.0"/><circle cx="77" cy="48" r="1.0"/></g>
        <g transform="translate(86, 14)"><circle cx="12" cy="12" r="10" fill="#f4f8f4" stroke="#2c6b36" stroke-width="1.3"/><ellipse cx="12" cy="12" rx="1.6" ry="5.5" transform="rotate(28 12 12)" fill="#c9a536" stroke="#755c14" stroke-width="0.7"/></g>`});break;case"aphids":t=nt({fill:"#489151",stroke:"#25592c",veinColor:"#2c6834",extra:`<g fill="#b5e346" stroke="#3c691c" stroke-width="0.75">
          <ellipse cx="59" cy="61" rx="2.4" ry="3.3"/><ellipse cx="64" cy="66" rx="2.3" ry="3.1"/><ellipse cx="55" cy="68" rx="2.2" ry="3.0"/><ellipse cx="61" cy="54" rx="2.1" ry="2.8"/><ellipse cx="57" cy="76" rx="1.9" ry="2.6"/>
        </g>
        <path d="M58 58 L56 56 M60 58 L62 56 M63 63 L61 61 M65 63 L67 61" stroke="#3c691c" stroke-width="0.7" stroke-linecap="round"/>
        <ellipse cx="75" cy="52" rx="3.2" ry="2.4" fill="#d9f0ff" stroke="#7fb9e0" stroke-width="0.7" opacity="0.9"/>`});break;case"whiteflies":t=nt({fill:"#468f4f",stroke:"#25592c",veinColor:"#2b6734",extra:`<g fill="#ffffff" stroke="#8597a6" stroke-width="0.8" stroke-linejoin="round">
          <path d="M84 22 L93 16 L90 25 Z M84 22 L93 28 L90 19 Z"/>
          <path d="M25 22 L16 16 L19 25 Z M25 22 L16 28 L19 19 Z"/>
          <path d="M95 40 L103 35 L101 43 Z M95 40 L103 45 L101 37 Z"/>
          <path d="M18 42 L10 38 L12 45 Z M18 42 L10 47 L12 40 Z"/>
        </g>
        <g fill="#f0e48c"><circle cx="84" cy="22" r="1.2"/><circle cx="25" cy="22" r="1.2"/><circle cx="95" cy="40" r="1.1"/></g>`});break;case"broad_mites":t=`<defs><linearGradient id="${i}-sh" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#358546"/><stop offset="65%" stop-color="#75692c"/><stop offset="100%" stop-color="#5c4620"/>
      </linearGradient></defs>
      <path d="M52 86 L52 46" stroke="#245c2c" stroke-width="2.6" stroke-linecap="round"/>
      <path d="M52 72 C42 54 44 31 57 18 C64 31 69 47 59 72 Z" fill="url(#${i}-sh)" stroke="#1d5227" stroke-width="1.4" stroke-linejoin="round"/>
      <path d="M51 68 C33 64 22 49 30 39 C38 45 45 54 51 68 Z" fill="#469452" stroke="#1d5227" stroke-width="1.35"/>
      <path d="M52 54 Q40 42 35 30 Q47 36 52 49" fill="#827031" stroke="#3f3616" stroke-width="1.2"/>
      <circle cx="82" cy="34" r="15" fill="#edf5ef" stroke="#266131" stroke-width="2.2"/>
      <circle cx="82" cy="34" r="12" fill="none" stroke="#a6c7ad" stroke-width="0.9" stroke-dasharray="2 2"/>
      <line x1="93" y1="45" x2="105" y2="57" stroke="#266131" stroke-width="3.5" stroke-linecap="round"/>
      <ellipse cx="82" cy="30" rx="4" ry="2.8" fill="#d9ba52" stroke="#856e1d" stroke-width="0.8"/>
      <text x="82" y="42.5" text-anchor="middle" font-family="system-ui, sans-serif" font-size="8.5" font-weight="700" fill="#1d5227">60\xD7</text>`;break;case"light_stress":t=`<defs>
        <linearGradient id="${i}-bleach" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stop-color="#60a85b"/><stop offset="55%" stop-color="#e3de6b"/><stop offset="100%" stop-color="#f7f4b2"/>
        </linearGradient>
      </defs>
      <rect x="34" y="7" width="52" height="5.5" rx="2.5" fill="#52606d" stroke="#2f3b45" stroke-width="1"/>
      <g stroke="#f0b429" stroke-width="1.8" stroke-linecap="round" opacity="0.9">
        <line x1="42" y1="15" x2="36" y2="29"/><line x1="54" y1="15" x2="52" y2="30"/><line x1="66" y1="15" x2="68" y2="30"/><line x1="78" y1="15" x2="84" y2="29"/>
      </g>
      <path d="M60 88 L60 52" stroke="#296632" stroke-width="3" stroke-linecap="round"/>
      <path d="M60 60 C42 66 25 53 18 33 L24 38 L22 42 C33 52 46 54 60 51 Z" fill="#4f9c58" stroke="#24592b" stroke-width="1.4" stroke-linejoin="round"/>
      <path d="M60 60 C78 66 95 53 102 33 L96 38 L98 42 C87 52 74 54 60 51 Z" fill="url(#${i}-bleach)" stroke="#8c8224" stroke-width="1.4" stroke-linejoin="round"/>
      <path d="M36 53 L48 53 M72 53 L84 53" stroke="#2d6b35" stroke-width="0.9" opacity="0.6"/>`;break;case"n_tox":t=`<defs><linearGradient id="${i}-claw" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="#19632c"/><stop offset="100%" stop-color="#0e3d1a"/>
      </linearGradient></defs>
      <path d="M60 88 L60 36" stroke="#12421e" stroke-width="3.2" stroke-linecap="round"/>
      <path d="M60 44 C42 36 22 41 18 70 C24 58 31 53 38 54 C46 54 53 54 60 53 Z" fill="url(#${i}-claw)" stroke="#092910" stroke-width="1.5" stroke-linejoin="round"/>
      <path d="M60 44 C78 36 98 41 102 70 C96 58 89 53 82 54 C74 54 67 54 60 53 Z" fill="url(#${i}-claw)" stroke="#092910" stroke-width="1.5" stroke-linejoin="round"/>
      <path d="M36 44 Q46 42 54 46 M66 46 Q74 42 84 44" stroke="#75c787" stroke-width="1.2" stroke-linecap="round" fill="none" opacity="0.55"/>
      <path d="M60 36 C55 24 57 18 60 14 C63 18 65 24 60 36 Z" fill="#175927" stroke="#092910" stroke-width="1.2"/>`;break;case"wind_burn":t=`<path d="M66 88 L66 34" stroke="#296632" stroke-width="3" stroke-linecap="round"/>
      <path d="M66 44 C82 37 97 39 105 46 C93 51 80 51 66 51 Z" fill="#4b9955" stroke="#24592b" stroke-width="1.4"/>
      <path d="M66 44 C50 38 39 51 45 69 C50 56 56 54 66 54 Z" fill="#34753d" stroke="#1b4a22" stroke-width="1.5"/>
      <path d="M66 58 C84 54 96 60 101 70 C90 67 78 65 66 64 Z" fill="#3e8747" stroke="#1f5226" stroke-width="1.35"/>
      <g stroke="#2980b9" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none">
        <path d="M10 34 H34 L28 29"/><path d="M8 48 H32 L26 43"/><path d="M12 62 H34 L28 57"/>
      </g>`;break;case"overwater":t=`<defs><linearGradient id="${i}-pot" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="#3c6685"/><stop offset="100%" stop-color="#284861"/>
      </linearGradient></defs>
      <path d="M32 64 L36 89 H84 L88 64 Z" fill="url(#${i}-pot)" stroke="#1d384d" stroke-width="1.5" stroke-linejoin="round"/>
      <rect x="30" y="61" width="60" height="5" rx="2" fill="#4a799c" stroke="#1d384d" stroke-width="1.3"/>
      <path d="M40 75 Q48 71 56 75 T72 75 T82 75" stroke="#8fd3ff" stroke-width="1.9" fill="none" stroke-linecap="round"/>
      <path d="M43 82 Q52 79 60 82 T77 82" stroke="#8fd3ff" stroke-width="1.4" fill="none" opacity="0.7" stroke-linecap="round"/>
      <path d="M60 61 L60 28" stroke="#286330" stroke-width="3" stroke-linecap="round"/>
      <path d="M60 35 C42 24 23 38 25 60 C33 46 46 42 60 44 Z" fill="#3b8245" stroke="#205227" stroke-width="1.5"/>
      <path d="M60 35 C78 24 97 38 95 60 C87 46 74 42 60 44 Z" fill="#3b8245" stroke="#205227" stroke-width="1.5"/>
      <path d="M60 28 C55 20 57 14 60 11 C63 14 65 20 60 28 Z" fill="#489452" stroke="#205227" stroke-width="1.2"/>`;break;case"underwater":t=`<path d="M32 64 L36 89 H84 L88 64 Z" fill="#bfa077" stroke="#7d5f3c" stroke-width="1.5" stroke-linejoin="round"/>
      <rect x="30" y="61" width="60" height="5" rx="2" fill="#cfaE84" stroke="#7d5f3c" stroke-width="1.3"/>
      <path d="M43 70 L49 78 L55 72 L60 80 M68 70 L74 79 L78 73" stroke="#6e4f2c" stroke-width="1.3" fill="none" stroke-linecap="round"/>
      <path d="M60 61 Q60 44 63 32" stroke="#5b8248" stroke-width="2.4" fill="none" stroke-linecap="round"/>
      <path d="M61 38 C48 44 37 54 32 65 C41 56 50 50 61 46 Z" fill="#82ab67" stroke="#4f703a" stroke-width="1.35"/>
      <path d="M61 38 C74 44 84 54 88 65 C79 56 70 50 61 46 Z" fill="#82ab67" stroke="#4f703a" stroke-width="1.35"/>
      <path d="M61 49 C51 54 44 61 40 69 C48 62 54 57 61 54 Z" fill="#92b876" stroke="#587a42" stroke-width="1.1"/>`;break;case"pythium":t=`<rect x="28" y="52" width="64" height="37" rx="5" fill="#4a382b" stroke="#2e2118" stroke-width="1.5"/>
      <path d="M60 52 L60 20" stroke="#5d854c" stroke-width="2.6" stroke-linecap="round"/>
      <path d="M60 27 C44 33 34 42 32 49 C43 43 52 37 60 34 Z" fill="#96b562" stroke="#557034" stroke-width="1.3"/>
      <path d="M60 27 C76 33 86 42 88 49 C77 43 68 37 60 34 Z" fill="#96b562" stroke="#557034" stroke-width="1.3"/>
      <g stroke="#8c4e24" stroke-width="2.7" stroke-linecap="round" fill="none">
        <path d="M60 54 C53 63 45 73 41 85"/><path d="M60 54 C58 67 62 76 57 86"/><path d="M60 54 C67 64 75 73 79 85"/>
      </g>
      <g stroke="#613314" stroke-width="1.5" stroke-linecap="round" fill="none">
        <path d="M51 67 L46 72 M69 68 L74 74 M59 73 L64 78"/>
      </g>`;break;case"damping_off":t=`<rect x="24" y="64" width="72" height="25" rx="4" fill="#3a596d" stroke="#233b4a" stroke-width="1.5"/>
      <path d="M32 72 Q46 69 60 72 T88 72" stroke="#7fb9e0" stroke-width="1.3" fill="none" opacity="0.6"/>
      <path d="M58 64 L58 55" stroke="#6b3416" stroke-width="1.4" stroke-linecap="round"/>
      <circle cx="58" cy="56" r="2.2" fill="#823b16"/>
      <path d="M58 55 Q73 42 89 47" stroke="#549e57" stroke-width="2.6" fill="none" stroke-linecap="round"/>
      <ellipse cx="91" cy="43" rx="8.5" ry="4.2" transform="rotate(-14 91 43)" fill="#6ec071" stroke="#2c6b34" stroke-width="1.1"/>
      <ellipse cx="92" cy="51.5" rx="7.8" ry="3.8" transform="rotate(14 92 51.5)" fill="#6ec071" stroke="#2c6b34" stroke-width="1.1"/>`;break;case"botrytis":t=`<defs><radialGradient id="${i}-rot" cx="50%" cy="50%" r="55%">
        <stop offset="0%" stop-color="#5e5248"/><stop offset="65%" stop-color="#87796c"/><stop offset="100%" stop-color="#a89b8d"/>
      </radialGradient></defs>
      <path d="M60 78 L60 91" stroke="#285c2d" stroke-width="3.2" stroke-linecap="round"/>
      <path d="M60 12 C72 19 79 34 78 52 C77 65 73 74 68 78 H52 C47 74 43 65 42 52 C41 34 48 19 60 12 Z" fill="#468a4b" stroke="#235227" stroke-width="1.5"/>
      <path d="M46 28 C41 25 38 29 43 34 M74 28 C79 25 82 29 77 34 M43 56 C37 54 35 59 42 63 M77 58 C83 56 84 61 76 64" fill="#5aa35c" stroke="#235227" stroke-width="1.1"/>
      <ellipse cx="60" cy="48" rx="12.5" ry="16" fill="url(#${i}-rot)" stroke="#5c5046" stroke-width="1.1" stroke-dasharray="2.5 1.5"/>
      <path d="M72 44 L100 32 L96 41 L74 49 Z" fill="#ebd250" stroke="#99821f" stroke-width="1.2" stroke-linejoin="round"/>
      <path d="M97 34 L104 30" stroke="#c7522a" stroke-width="1.3" stroke-dasharray="2 1.5"/>`;break;case"hermie":t=`<path d="M60 76 L60 91" stroke="#285c2d" stroke-width="3" stroke-linecap="round"/>
      <path d="M60 14 C72 22 78 44 73 75 H47 C42 44 48 22 60 14 Z" fill="#448a4a" stroke="#225227" stroke-width="1.5"/>
      <path d="M54 35 Q60 22 65 34" stroke="#f7dc3e" stroke-width="4.2" stroke-linecap="round" fill="none"/>
      <path d="M63 48 Q73 37 72 50" stroke="#f7dc3e" stroke-width="3.8" stroke-linecap="round" fill="none"/>
      <path d="M49 52 Q54 43 57 53" stroke="#f2cf30" stroke-width="3.2" stroke-linecap="round" fill="none"/>
      <ellipse cx="47" cy="72" rx="4.5" ry="5.5" fill="#d9c648" stroke="#7d6f18" stroke-width="1.2"/>
      <ellipse cx="73" cy="72" rx="4.5" ry="5.5" fill="#d9c648" stroke="#7d6f18" stroke-width="1.2"/>`;break;case"foxtailing":t=`<rect x="38" y="6" width="44" height="4.5" rx="2" fill="#f0b429"/>
      <path d="M60 78 L60 91" stroke="#285c2d" stroke-width="3" stroke-linecap="round"/>
      <path d="M60 32 C74 39 78 58 72 78 H48 C42 58 46 39 60 32 Z" fill="#448c4a" stroke="#225227" stroke-width="1.5"/>
      <path d="M57 38 L53 16 L61 28 L66 13 L71 36 Z" fill="#77c26e" stroke="#29632f" stroke-width="1.35" stroke-linejoin="round"/>
      <path d="M47 48 L36 30 L51 40 Z M73 46 L85 30 L71 39 Z" fill="#77c26e" stroke="#29632f" stroke-width="1.25" stroke-linejoin="round"/>
      <g stroke="#f0b429" stroke-width="1.4" stroke-linecap="round" opacity="0.85">
        <line x1="46" y1="13" x2="43" y2="21"/><line x1="60" y1="13" x2="60" y2="20"/><line x1="74" y1="13" x2="77" y2="21"/>
      </g>`;break;case"hlvd":t=`<path d="M44 88 L44 38 M44 50 L74 66 M44 62 L24 72" stroke="#6a7d52" stroke-width="2.6" stroke-linecap="round" fill="none"/>
      <circle cx="44" cy="34" r="6.5" fill="#7ca368" stroke="#456138" stroke-width="1.2"/>
      <circle cx="75" cy="66" r="5" fill="#8bb076" stroke="#456138" stroke-width="1.1"/>
      <circle cx="24" cy="72" r="4.5" fill="#8bb076" stroke="#456138" stroke-width="1.1"/>
      <rect x="64" y="16" width="42" height="24" rx="6" fill="#edf5ef" stroke="#266131" stroke-width="1.5"/>
      <text x="85" y="32" text-anchor="middle" font-family="system-ui, sans-serif" font-size="10" font-weight="700" fill="#1d5227">PCR</text>`;break;case"gnats":t=`<rect x="18" y="60" width="84" height="29" rx="4" fill="#4b3a2c" stroke="#2d2219" stroke-width="1.5"/>
      <path d="M32 74 Q36 72 40 74 M54 78 Q58 76 62 78" stroke="#d9e3cf" stroke-width="2.1" stroke-linecap="round" fill="none"/>
      <rect x="78" y="18" width="20" height="30" rx="2.5" fill="#f7da3e" stroke="#a68a14" stroke-width="1.4"/>
      <line x1="88" y1="48" x2="88" y2="60" stroke="#7d6b1e" stroke-width="1.5"/>
      <g fill="#1c2024">
        <ellipse cx="38" cy="38" rx="2.8" ry="1.8"/><ellipse cx="56" cy="29" rx="2.8" ry="1.8"/><ellipse cx="47" cy="49" rx="2.5" ry="1.6"/><circle cx="85" cy="29" r="1.9"/><circle cx="91" cy="37" r="1.7"/>
      </g>
      <g stroke="#788591" stroke-width="0.9" fill="none">
        <path d="M35 36 L31 32 M41 36 L45 32 M53 27 L49 23 M59 27 L63 23"/>
      </g>`;break;default:t=nt({fill:"#489451",stroke:"#25592c",veinColor:"#2c6834"})}return`<svg class="symptom-svg" viewBox="0 0 120 96" width="120" height="96" aria-hidden="true"><rect x="2" y="2" width="116" height="92" rx="10" fill="var(--secondary-background-color, rgba(127,127,127,0.08))" stroke="var(--divider-color, rgba(127,127,127,0.28))" stroke-width="1.2"/>${t}</svg>`}function ai({loc:s,zoneId:i,symptomId:t,docsUrl:e,activeCtx:r,live:a,canAskAi:n,callbacks:o}){let l=s.ui,c=s.decimal_sep||".",u=Array.isArray(s.triage_zones)?s.triage_zones:[],d=u.find(f=>f.id===i)||u[0];if(!d)return{template:m,zoneId:i,symptomId:t};let h=Array.isArray(d.symptoms)?d.symptoms:[],g=h.find(f=>f.id===t)||h[0];return g?{template:p`
    <div class="section-block">
      <div class="step-label">${l.diag_step1}</div>
      <div class="zone-picker-wrap">
        ${Ke(ri(d.id))}
        <div class="pill-row" style="margin-bottom: 0; flex: 1;">
          ${u.map(f=>p`
              <button
                type="button"
                class="pill ${f.id===d.id?"active":""}"
                aria-pressed=${f.id===d.id?"true":"false"}
                data-zone=${f.id}
                @click=${()=>o.onSelectZone(f.id,f.symptoms[0]?.id??"")}
              >
                ${f.label}
              </button>
            `)}
        </div>
      </div>
      <div class="step-label">${l.diag_step2}</div>
      <div class="pill-row">
        ${h.map(f=>p`
            <button
              type="button"
              class="pill pill-sub ${f.id===g.id?"active":""}"
              aria-pressed=${f.id===g.id?"true":"false"}
              data-symptom=${f.id}
              @click=${()=>o.onSelectSymptom(f.id)}
            >
              ${f.label}
            </button>
          `)}
      </div>
      <div class="result-box">
        <div class="result-header">
          <div>
            <div class="eyebrow">${l.diag_cause}</div>
            <div class="result-title">${g.cause}</div>
          </div>
          <span class="badge badge-accent">${g.tag}</span>
        </div>
        <div class="diag-visual-row">
          <div class="symptom-svg-card">
            ${Ke(ii(g.id))}
            <div class="symptom-svg-caption">${l.diag_svg_caption}</div>
          </div>
          <div style="flex: 1; min-width: 210px;">
            <p class="result-text" style="margin-top: 0;">
              <strong>${l.diag_why}:</strong> ${g.why}
            </p>
            <div class="result-subhead">${l.diag_check}</div>
            <div data-live-slot="diag-live">
              ${Nr(r,a,g.id,l,c)}
            </div>
            <ul class="clean-list">
              ${g.check.map(f=>p`<li>${f}</li>`)}
            </ul>
          </div>
        </div>
        <div class="result-subhead">${l.diag_action}</div>
        <p class="result-text">${g.action}</p>
        ${g.confused?p`
              <p class="result-text">
                <strong>${l.diag_confused}:</strong> ${g.confused}
              </p>
            `:m}
        <div class="result-footer">
          <span class="hint">${l.diag_note}</span>
          <div class="diag-footer-actions">
            ${n&&o.onAskAiAboutSymptom?p`
                  <button
                    type="button"
                    class="mini-btn diag-ask-ai-btn"
                    data-ask-ai-symptom=${g.id}
                    @click=${()=>o.onAskAiAboutSymptom?.(g)}
                  >
                    ✨ ${l.diag_ask_ai_btn||"Ask AI about this symptom \u2192"}
                  </button>
                `:m}
            <a
              class="link-btn"
              href=${e(g.chapter)}
              target="_blank"
              rel="noopener noreferrer"
              >${l.read_chapter} ↗</a
            >
          </div>
        </div>
      </div>
    </div>
  `,zoneId:d.id,symptomId:g.id}:{template:m,zoneId:d.id,symptomId:""}}function si(s){return s==="variable"?"badge-tier-4":s==="stepped"?"badge-tier-3":s==="on_off"?"badge-tier-2":s==="passive"?"badge-tier-1":"badge-tier-0"}function Pa(s){return s==="P0"?"badge-danger":s==="P1"?"badge-warn":s==="P2"?"badge-info":"badge-soft"}function Da(s){return s==="core"?"imp-core":s==="high"?"imp-high":s==="situational"?"imp-situational":s==="not_needed"?"imp-not-needed":"imp-optional"}function Ia(s){return s==="full"?"badge-tier-4":s==="precision"?"badge-tier-3":s==="starter"?"badge-tier-2":"badge-tier-0"}function Fa(s){return String(s||"\u2014").replace(/^[★●◐○—–-]\s*/u,"").trim()||"\u2014"}function Na(s){return s==="core"?p`
      <svg
        class="imp-icon"
        width="14"
        height="14"
        viewBox="0 0 16 16"
        aria-hidden="true"
        data-imp-icon="core"
      >
        ${X`<path d="M8 1.6l1.9 3.85 4.25.62-3.08 3 .73 4.23L8 11.3l-3.8 2 .73-4.23-3.08-3 4.25-.62z" fill="currentColor" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round" />`}
      </svg>
    `:s==="high"?p`
      <svg
        class="imp-icon"
        width="14"
        height="14"
        viewBox="0 0 16 16"
        aria-hidden="true"
        data-imp-icon="high"
      >
        ${X`<circle cx="8" cy="8" r="5" fill="currentColor" stroke="currentColor" stroke-width="1.8" />`}
      </svg>
    `:s==="situational"?p`
      <svg
        class="imp-icon"
        width="14"
        height="14"
        viewBox="0 0 16 16"
        aria-hidden="true"
        data-imp-icon="situational"
      >
        ${X`<circle cx="8" cy="8" r="5" fill="none" stroke="currentColor" stroke-width="1.8" /><path d="M8 3a5 5 0 0 0 0 10z" fill="currentColor" />`}
      </svg>
    `:s==="not_needed"?p`
      <svg
        class="imp-icon"
        width="14"
        height="14"
        viewBox="0 0 16 16"
        aria-hidden="true"
        data-imp-icon="not_needed"
      >
        ${X`<line x1="3.5" y1="8" x2="12.5" y2="8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />`}
      </svg>
    `:p`
    <svg
      class="imp-icon"
      width="14"
      height="14"
      viewBox="0 0 16 16"
      aria-hidden="true"
      data-imp-icon="optional"
    >
      ${X`<circle cx="8" cy="8" r="5" fill="none" stroke="currentColor" stroke-width="1.8" />`}
    </svg>
  `}function ni({loc:s,lang:i,reports:t,recipesUrl:e,docsUrl:r,callbacks:a}){let n=s.ui,o=s.decimal_sep||".",l=Array.isArray(t)?t:[],c=l.length>1,u=Array.isArray(s.chapters)&&s.chapters[0]?.file||"00-planning-and-setup-basics.md",d=n.setup_tiers||{},h=[{code:"T0",tier:"none",label:d.none||"Not configured"},{code:"T1",tier:"passive",label:d.passive||"Monitor only"},{code:"T2",tier:"on_off",label:d.on_off||"On / Off"},{code:"T3",tier:"stepped",label:d.stepped||"Stepped"},{code:"T4",tier:"variable",label:d.variable||"Variable / Loop"}];return p`
    <div class="section-block">
      ${c?p`<div class="panel-title">${n.setup_title}</div>`:m}
      <div class="tier-legend" aria-label=${n.setup_legend_title||"Control tiers"}>
        <span class="tier-legend-title">
          ${n.setup_legend_title||"Control tiers:"}
        </span>
        ${h.map(g=>p`
            <span class="tier-legend-item">
              <span class="badge ${si(g.tier)}">${g.code}</span>
              ${g.label}
            </span>
          `)}
      </div>

      ${l.map((g,b)=>{let f=g.i18n?.[i]||g.i18n?.en||g,y=Array.isArray(f.capabilities)?f.capabilities:[],L=Array.isArray(f.recommendations)?f.recommendations:[],S=x(Number(g.observed_hours||0),o,1),R=x(Number(g.observed_hours||0),o,0),$=x(Number(g.warmup_hours||72),o,0),C;L.length>0?C=p`<span class="badge badge-warn">
            ${n.setup_status_recs.replace("{count}",String(L.length))}
          </span>`:g.warmup_complete?C=p`<span class="badge badge-ok">${n.setup_status_ok}</span>`:C=p`<span class="badge badge-soft">
            ${n.setup_status_warmup.replace("{observed}",S).replace("{warmup}",$)}
          </span>`;let j=c?g.growbox:n.setup_title;return p`
          <div class="setup-report">
            <div class="targets-bar">
              <div class="panel-title" style="margin-bottom: 0;">${j}</div>
              <div class="setup-header-badges">
                ${f.setup_stage_label?p`<span class="badge ${Ia(g.setup_stage)}">
                      ${f.setup_stage_label}
                    </span>`:m}
                ${C}
              </div>
            </div>

            <div class="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>${n.setup_col_importance||"Importance"}</th>
                    <th>${n.setup_col_subsystem}</th>
                    <th>${n.setup_col_tier}</th>
                    <th>${n.setup_col_details}</th>
                  </tr>
                </thead>
                <tbody>
                  ${y.map(A=>{let F=!!(A.tier&&A.tier!=="none"),T=A.importance==="not_needed"&&!F,U=A.tier_code?`${A.tier_code} \xB7 `:"",V=Fa(A.importance_label),H=m;if(A.advisor_status==="bottleneck"&&A.recommendation_code){let _=`rec-${b}-${A.recommendation_code}`;H=p`<button
                        type="button"
                        class="setup-rec-link"
                        data-scroll-rec=${_}
                        @click=${()=>a.onScrollToRecommendation(_)}
                      >
                        ${n.setup_row_see_rec||"See recommendation \u2193"}
                      </button>`}else A.advisor_status==="room_ok"&&A.advisor_status_label?H=p`<span class="setup-row-status setup-row-ok">
                        ${A.advisor_status_label}
                      </span>`:A.advisor_status==="not_needed"&&A.advisor_status_label&&(H=p`<span class="hint">
                        ${A.advisor_status_label}
                      </span>`);return p`
                      <tr class=${F?"":"setup-row-muted"}>
                        <td class="setup-imp-cell ${Da(A.importance)}">
                          <span class="setup-imp-wrap">
                            ${Na(A.importance)}
                            <span>${V}</span>
                          </span>
                        </td>
                        <td><strong>${A.label||A.subsystem||""}</strong></td>
                        <td>
                          ${T?p`<span class="badge badge-tier-0">
                                ${V}
                              </span>`:p`<span class="badge ${si(A.tier)}">
                                ${`${U}${A.tier_label||A.tier||""}`}
                              </span>`}
                        </td>
                        <td class="setup-detail-cell">
                          ${A.detail||H!==m?p`${A.detail||""}${H}`:p`<span class="hint">—</span>`}
                        </td>
                      </tr>
                    `})}
                </tbody>
              </table>
            </div>

            ${L.length>0?p`
                  <div class="panel-card" style="margin-top: 12px;">
                    <div class="panel-title">${n.setup_rec_heading}</div>
                    <ul class="setup-rec-list">
                      ${L.map(A=>p`
                          <li
                            class="setup-rec-item"
                            id=${`rec-${b}-${A.code||""}`}
                          >
                            <span class="badge ${Pa(A.priority)}">
                              ${A.priority||""}
                            </span>
                            <div>
                              <strong>${A.title||""}:</strong>
                              <span>${A.reason||""}</span>
                            </div>
                          </li>
                        `)}
                    </ul>
                  </div>
                `:m}

            ${g.warmup_complete?L.length===0?p`
                    <div class="checklist-box">
                      <span class="badge badge-ok">
                        ${n.setup_all_good.replace("{observed}",R)}
                      </span>
                    </div>
                  `:m:p`
                  <div class="checklist-box">
                    <span class="hint">
                      ${n.setup_warmup_note.replace("{observed}",S).replaceAll("{warmup}",$)}
                    </span>
                  </div>
                `}
          </div>
        `})}

      <div class="result-footer">
        ${/^https?:\/\//i.test(e)?p`<a
              class="link-btn"
              href=${e}
              target="_blank"
              rel="noopener noreferrer"
              >${n.setup_recipes_link} ↗</a
            >`:m}
        <a
          class="link-btn"
          href=${r(u)}
          target="_blank"
          rel="noopener noreferrer"
          >${n.setup_ch00_link} ↗</a
        >
      </div>
    </div>
  `}function oi({loc:s,lang:i,config:t,genetics:e,phaseMetric:r,phases:a,substrates:n,activeCtx:o,live:l,liveEntries:c,allLiveZones:u,callbacks:d}){let h=s.ui,g=s.decimal_sep||".",b=o?.phase||t.active_phase||null,f=t.active_substrate||null,y=Array.isArray(t.active_entries)?t.active_entries:null,L=!!(y&&y.length>=2),S=y?y.filter(v=>Array.isArray(v.deviations)&&v.deviations.length>0):[],R=e==="autoflower",$=Number(t.autoflower_hours_on)||18,C=Math.max(0,Math.round((24-$)*10)/10),j=`${x($,g)}/${x(C,g)}`,A=h.targets_genetics_auto.replace("{sched}",j),F=a.some(v=>!!v.akf_rh_cap_active),T=h.live_actual_prefix||"Live",U=[{key:"vpd",label:h.chart_metric_vpd||"Leaf VPD"},{key:"temp",label:h.chart_metric_temp||"Temp \xB0C"},{key:"rh",label:h.chart_metric_rh||"RH %"},{key:"dli",label:h.chart_metric_dli||"DLI"}],V=Gr({phases:a,metric:r,lang:i,sep:g,activePhase:b,activeEntries:y,live:l,liveEntries:c,t:h}),H=Zr({substrates:n,lang:i,sep:g,activeSub:f,activeEntries:y,liveZones:u.length?u:l?.zones||[],t:h}),_=o?.targets||{},M=l?.isLightsOn===!1&&_.night_temp_c?_.night_temp_c:_.day_temp_c;return p`
    <div class="section-block">
      ${S.length>0?p`
            <div class="deviations-box">
              <div class="panel-title" style="margin-bottom: 6px;">
                ${h.deviations_title}
              </div>
              ${S.map(v=>p`
                  <div class="deviation-group">
                    <div class="deviation-tent">${v.name}</div>
                    <ul class="clean-list">
                      ${(v.deviations||[]).map(E=>{let O=E.i18n?.[i]||E.i18n?.en||{};return p`
                          <li>
                            <strong>${O.label||""}:</strong>
                            <code>${O.configured||""}</code>
                            <span class="hint">
                              (${h.deviations_rec} ${O.recommended||""} ·
                              ${O.source||""})
                            </span>
                          </li>
                        `})}
                    </ul>
                  </div>
                `)}
            </div>
          `:m}

      <div class="targets-bar">
        <div class="panel-title" style="margin-bottom: 0;">
          ${h.chart_phase_title||h.targets_phases}
        </div>
        <div class="preset-row" style="margin-bottom: 0;">
          ${U.map(v=>p`
              <button
                type="button"
                class="mini-btn ${r===v.key?"active":""}"
                aria-pressed=${r===v.key?"true":"false"}
                data-chart-metric=${v.key}
                @click=${()=>d.onSelectPhaseMetric(v.key)}
              >
                ${v.label}
              </button>
            `)}
        </div>
      </div>
      <div data-chart-slot="phase-profile">${_t(V)}</div>

      <div class="targets-bar" style="margin-top: 14px;">
        <div class="panel-title">${h.targets_phases}</div>
        <div class="preset-row">
          <button
            type="button"
            class="mini-btn ${R?"":"active"}"
            aria-pressed=${R?"false":"true"}
            data-genetics="photoperiod"
            @click=${()=>d.onSelectGenetics("photoperiod")}
          >
            ${h.targets_genetics_photo}
          </button>
          <button
            type="button"
            class="mini-btn ${R?"active":""}"
            aria-pressed=${R?"true":"false"}
            data-genetics="autoflower"
            @click=${()=>d.onSelectGenetics("autoflower")}
          >
            ${A}
          </button>
        </div>
      </div>

      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>${h.col_phase}</th>
              <th>${h.col_light}</th>
              <th>${h.col_temp}</th>
              <th>${h.col_rh}</th>
              <th>${h.col_vpd}</th>
              <th>${h.col_dli}</th>
              <th>${h.col_ppfd}</th>
            </tr>
          </thead>
          <tbody>
            ${a.map(v=>{let E=y?y.filter(Et=>Et.phase===v.phase).map(Et=>Et.name):[],O=y?E.length>0:v.phase===b,N=!!(l&&o&&o.phase===v.phase),k=L&&E.length>0?`${h.active_badge} \xB7 ${E.join(", ")}`:h.active_badge,D=v.names?.[i]||v.names?.en||v.phase,K=v.photoperiod_h===0?"0/24":R?j:`${x(v.photoperiod_h,g)}/${x(24-v.photoperiod_h,g)}`,B=`${x(v.day_temp_c[0],g)}\u2013${x(v.day_temp_c[1],g)}\xB0 / ${x(v.night_temp_c[0],g)}\u2013${x(v.night_temp_c[1],g)}\xB0`,w=`${x(v.target_rh_pct[0],g)}\u2013${x(v.target_rh_pct[1],g)}%${v.akf_rh_cap_active?"*":""}`,z=v.leaf_vpd_kpa?`${x(v.leaf_vpd_kpa[0],g,2)}\u2013${x(v.leaf_vpd_kpa[1],g,2)}`:"\u2014",G=v.dli_mol_m2_d?`${x(v.dli_mol_m2_d[0],g)}\u2013${x(v.dli_mol_m2_d[1],g)}`:"\u2014",et=R?v.ppfd_auto||v.ppfd_18h:v.ppfd_12h||v.ppfd_18h,I=et?`${et[0]}\u2013${et[1]}`:"\u2014",Q=N&&l&&l.temp!==null?p`
                      <div class="target-live-row">
                        <span
                          class="badge live-inline ${tt(l.temp,M??v.day_temp_c,1.5)}"
                          title=${M?`${h.live_target_prefix}: ${x(M[0],g,1)}\u2013${x(M[1],g,1)} \xB0C`:""}
                        >
                          ${T}: ${x(l.temp,g,1)} °C
                        </span>
                      </div>
                    `:m,st=N&&l&&l.rh!==null?p`
                      <div class="target-live-row">
                        <span
                          class="badge live-inline ${Number.isFinite(_.max_rh_pct)&&l.rh>Number(_.max_rh_pct)?"badge-danger":tt(l.rh,_.rh_pct??v.target_rh_pct,5)}"
                        >
                          ${T}: ${x(l.rh,g,0)}%
                        </span>
                      </div>
                    `:m,$t=N&&l&&l.vpd!==null?p`
                      <div class="target-live-row">
                        <span
                          class="badge live-inline ${tt(l.vpd,_.vpd_kpa??v.leaf_vpd_kpa,.2)}"
                        >
                          ${T}: ${x(l.vpd,g,2)} kPa
                        </span>
                      </div>
                    `:m,wt=N&&l&&l.dli!==null?p`
                      <div class="target-live-row">
                        <span
                          class="badge live-inline ${Ir(l.dli,_.dli??v.dli_mol_m2_d)}"
                        >
                          ${T}: ${x(l.dli,g,1)} mol/m²/d
                        </span>
                      </div>
                    `:m,Kt=N&&l&&l.ppfd!==null?p`
                      <div class="target-live-row">
                        <span
                          class="badge live-inline ${tt(l.ppfd,_.ppfd??et,100)}"
                        >
                          ${T}: ${Math.round(l.ppfd)}
                        </span>
                      </div>
                    `:m;return p`
                <tr class=${O?"row-active":""}>
                  <td>
                    <strong>${D}</strong>
                    ${O?p` <span class="badge badge-ok">${k}</span>`:m}
                  </td>
                  <td><code>${K}</code></td>
                  <td>${B}${Q}</td>
                  <td>${w}${st}</td>
                  <td>${z}${$t}</td>
                  <td>${G}${wt}</td>
                  <td>${I}${Kt}</td>
                </tr>
              `})}
          </tbody>
        </table>
      </div>
      ${Fr(o,l,h,g)}
      ${F?p`<div class="hint" style="margin-top: 6px;">${h.targets_akf_note}</div>`:m}

      <div class="panel-title" style="margin-top: 16px;">${h.targets_substrates}</div>
      <div data-chart-slot="substrate-vwc">${_t(H)}</div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>${h.col_sub}</th>
              <th>${h.col_vwc}</th>
              <th>${h.col_pulse}</th>
              <th>${h.col_ph}</th>
              <th>${h.col_ec}</th>
            </tr>
          </thead>
          <tbody>
            ${n.map(v=>{let E=y?y.filter(z=>Array.isArray(z.substrates)&&z.substrates.includes(v.substrate)).map(z=>z.name):[],O=y?E.length>0:v.substrate===f,N=L&&E.length>0?`${h.active_badge} \xB7 ${E.join(", ")}`:h.active_badge,k=v.names?.[i]||v.names?.en||v.substrate,D=v.i18n?.[i]||v.i18n?.en||{},K=D.ec_veg||"",B=D.ec_flower||"",w=K===B?K:`${K} / ${B}`;return p`
                <tr class=${O?"row-active":""}>
                  <td>
                    <strong>${k}</strong>
                    ${O?p` <span class="badge badge-ok">${N}</span>`:m}
                  </td>
                  <td>
                    ${x(v.veg_vwc_pct[0],g)}–${x(v.veg_vwc_pct[1],g)}% /
                    ${x(v.flower_vwc_pct[0],g)}–${x(v.flower_vwc_pct[1],g)}%
                  </td>
                  <td>${v.pulse_seconds}s / ${v.soak_minutes}m</td>
                  <td><code>${D.ph_range||""}</code></td>
                  <td><code>${w}</code></td>
                </tr>
              `})}
          </tbody>
        </table>
      </div>

      <div class="checklist-box">
        <div class="panel-title" style="margin-bottom: 4px;">
          ${h.drying_checklist_title}
        </div>
        <div class="hint" style="margin-bottom: 6px;">${h.drying_checklist_note}</div>
        <ul class="clean-list">
          ${h.drying_checklist_items.map(v=>p`<li>${v}</li>`)}
        </ul>
      </div>
    </div>
  `}var li="https://github.com/manndreas/kraut-control/blob/main/docs/guide",za="https://github.com/manndreas/kraut-control/blob/main/docs/HARDWARE_RECIPES.md",Oa="/kraut_control_static/field_guide_locale",Ka=typeof import.meta<"u"&&import.meta.url?new URL(import.meta.url).search:"",Lt=new Map,He=new Map,ci="kraut_control_field_guide_state_v1",di=["diagnostics","ai_check","calculators","targets","chapters","setup"];function Be(s){return s.trim().toLowerCase().replace(/[^a-z0-9]+/g,"_").replace(/^_+|_+$/g,"")}var Ue=class extends Y{constructor(){super();this._rawConfig={};this._hass=null;this._langManual=!1;this._geneticsManual=!1;this._restoredTabFromSession=!1;this._aiStateByTent={};this._lastLiveSig="";this._hydrated=!1;this._hydrating=!1;this._hydrateSeq=0;this._failedLocaleKeys=new Set;this._config={},this._lang="en",this._loadedLang=null,this._localeError=null,this._tab="diagnostics",this._calcKind="dli",this._handbookMode="chapters",this._glossaryCategoryIdx=null,this._selectedTentIdx=0,this._zoneId="lower",this._symptomId="n_def",this._genetics="photoperiod",this._phaseChartMetric="vpd",this._search="",this._ppfd=750,this._dliMode="ppfd_to_dli",this._targetDli=35,this._hours=12,this._airTemp=24.5,this._rh=52,this._leafOffset=-1.5,this._nightTemp=19,this._roomTemp=21,this._roomRh=48,this._ecVal=1.4,this._tapEc=.75,this._baseEc=.35,this._mixLiters=10,this._calcDirty=!1,this._liveTick=0,this._aiRev=0,this._restoreSessionState()}static{this.styles=[at,Dt,yt,dt,zr]}static{this.properties={_config:{state:!0},_lang:{state:!0},_loadedLang:{state:!0},_localeError:{state:!0},_tab:{state:!0},_calcKind:{state:!0},_handbookMode:{state:!0},_glossaryCategoryIdx:{state:!0},_selectedTentIdx:{state:!0},_zoneId:{state:!0},_symptomId:{state:!0},_genetics:{state:!0},_phaseChartMetric:{state:!0},_search:{state:!0},_dliMode:{state:!0},_ppfd:{state:!0},_targetDli:{state:!0},_hours:{state:!0},_airTemp:{state:!0},_rh:{state:!0},_leafOffset:{state:!0},_nightTemp:{state:!0},_roomTemp:{state:!0},_roomRh:{state:!0},_ecVal:{state:!0},_tapEc:{state:!0},_baseEc:{state:!0},_mixLiters:{state:!0},_calcDirty:{state:!0},_liveTick:{state:!0},_aiRev:{state:!0}}}static getStubConfig(){return{type:"custom:kraut-control-field-guide-card",initial_tab:"diagnostics"}}_sessionStorageKey(){let t=String(this._rawConfig.growbox||"").trim();return t?`${ci}:${Be(t)}`:ci}_restoreSessionState(){try{let e=(typeof window<"u"?window.sessionStorage:null)?.getItem?.(this._sessionStorageKey());if(!e)return;let r=JSON.parse(e);if(!r||typeof r!="object")return;if(typeof r.tab=="string"&&di.includes(r.tab)&&(this._tab=r.tab,this._restoredTabFromSession=!0),typeof r.calcKind=="string"&&Oe.includes(r.calcKind)&&(this._calcKind=r.calcKind),(r.handbookMode==="chapters"||r.handbookMode==="glossary")&&(this._handbookMode=r.handbookMode),(r.glossaryCategoryIdx===null||typeof r.glossaryCategoryIdx=="number"&&Number.isInteger(r.glossaryCategoryIdx)&&r.glossaryCategoryIdx>=0)&&(this._glossaryCategoryIdx=r.glossaryCategoryIdx),typeof r.selectedTentIdx=="number"&&Number.isInteger(r.selectedTentIdx)&&r.selectedTentIdx>=0&&(this._selectedTentIdx=r.selectedTentIdx),typeof r.zoneId=="string"&&r.zoneId&&(this._zoneId=r.zoneId),typeof r.symptomId=="string"&&r.symptomId&&(this._symptomId=r.symptomId),typeof r.search=="string"&&(this._search=r.search),r.langManual&&typeof r.lang=="string"&&r.lang&&(this._lang=r.lang,this._langManual=!0),r.geneticsManual&&(r.genetics==="photoperiod"||r.genetics==="autoflower")&&(this._genetics=r.genetics,this._geneticsManual=!0),(r.dliMode==="ppfd_to_dli"||r.dliMode==="dli_to_ppfd")&&(this._dliMode=r.dliMode),(r.phaseChartMetric==="vpd"||r.phaseChartMetric==="temp"||r.phaseChartMetric==="rh"||r.phaseChartMetric==="dli")&&(this._phaseChartMetric=r.phaseChartMetric),typeof r.calcDirty=="boolean"&&(this._calcDirty=r.calcDirty),this._calcDirty){let a=n=>{let o=r[n];return typeof o=="number"&&Number.isFinite(o)?o:null};this._ppfd=a("_ppfd")??this._ppfd,this._targetDli=a("_targetDli")??this._targetDli,this._hours=a("_hours")??this._hours,this._airTemp=a("_airTemp")??this._airTemp,this._rh=a("_rh")??this._rh,this._leafOffset=a("_leafOffset")??this._leafOffset,this._nightTemp=a("_nightTemp")??this._nightTemp,this._roomTemp=a("_roomTemp")??this._roomTemp,this._roomRh=a("_roomRh")??this._roomRh,this._ecVal=a("_ecVal")??this._ecVal,this._tapEc=a("_tapEc")??this._tapEc,this._baseEc=a("_baseEc")??this._baseEc,this._mixLiters=a("_mixLiters")??this._mixLiters}if(r.aiStateByTent&&typeof r.aiStateByTent=="object"){for(let[a,n]of Object.entries(r.aiStateByTent))if(n&&typeof n=="object"){let o=n;this._aiStateByTent[a]={focus:typeof o.focus=="string"?o.focus:"",busy:!1,result:o.result??null,error:typeof o.error=="string"?o.error:null,selectedSections:Array.isArray(o.selectedSections)?o.selectedSections.filter(l=>typeof l=="string"):null,photos:[]}}}}catch{}}_persistSessionState(){try{let t=typeof window<"u"?window.sessionStorage:null;if(!t?.setItem)return;let e={};for(let[a,n]of Object.entries(this._aiStateByTent))e[a]={focus:n.focus||"",result:n.result??null,error:n.error??null,selectedSections:n.selectedSections?[...n.selectedSections]:null};let r={tab:this._tab,calcKind:this._calcKind,handbookMode:this._handbookMode,glossaryCategoryIdx:this._glossaryCategoryIdx,selectedTentIdx:this._selectedTentIdx,zoneId:this._zoneId,symptomId:this._symptomId,search:this._search,lang:this._lang,langManual:this._langManual,genetics:this._genetics,geneticsManual:this._geneticsManual,phaseChartMetric:this._phaseChartMetric,dliMode:this._dliMode,calcDirty:this._calcDirty,aiStateByTent:e,_ppfd:this._ppfd,_targetDli:this._targetDli,_hours:this._hours,_airTemp:this._airTemp,_rh:this._rh,_leafOffset:this._leafOffset,_nightTemp:this._nightTemp,_roomTemp:this._roomTemp,_roomRh:this._roomRh,_ecVal:this._ecVal,_tapEc:this._tapEc,_baseEc:this._baseEc,_mixLiters:this._mixLiters};t.setItem(this._sessionStorageKey(),JSON.stringify(r))}catch{}}_aiState(t){let e=t?.entry_id||t?.name||"default";return this._aiStateByTent[e]||(this._aiStateByTent[e]={focus:"",busy:!1,result:null,error:null,selectedSections:null,photos:[]}),this._aiStateByTent[e]}_availableAiSections(t){return Array.isArray(t.ai_sections)&&t.ai_sections.length>0?t.ai_sections:["live_climate","statistics","hardware"]}_toggleAiSection(t,e){let r=this._aiState(t),a=this._availableAiSections(t),n=new Set(r.selectedSections!==null?r.selectedSections:a);n.has(e)?n.delete(e):n.add(e);let o=a.filter(l=>n.has(l));r.selectedSections=o.length===a.length?null:o,this._persistSessionState(),this._aiRev+=1}async _addAiPhotos(t,e){let r=this._aiState(t),a=Math.max(0,3-r.photos.length);if(a===0)return;let n=Array.from(e).slice(0,a),o=this._localeData()?.ui;for(let l of n){if(r.photos.length>=3)break;try{let c=await Rr(l);if(r.photos.length>=3)break;r.photos.push({id:`${Date.now()}-${Math.random().toString(36).slice(2,8)}`,name:l.name||"photo.jpg",previewUrl:c.previewUrl,base64:c.base64,mimeType:c.mimeType}),r.error=null}catch(c){let u=W(c);r.error=`${o?.ai_photo_error||"Could not attach photo:"} ${u}`}}this._aiRev+=1}_removeAiPhoto(t,e){let r=this._aiState(t);r.busy||(r.photos=r.photos.filter(a=>a.id!==e),this._aiRev+=1)}_availableLocales(){return Array.isArray(this._config.available_locales)&&this._config.available_locales.length>0?this._config.available_locales.map(t=>String(t).trim().toLowerCase()):["en","de"]}_normalizeLang(t){let e=this._availableLocales(),r=String(t||"en").trim().toLowerCase().replace("_","-").split("-")[0];return e.includes(r)?r:e[0]||"en"}_localeBaseUrl(){return String(this._config.locale_base_url||Oa).replace(/\/+$/,"")}_localeCacheKey(t){return`${this._localeBaseUrl()}|${t}`}_localeData(){return Lt.get(this._localeCacheKey(this._lang))||(this._loadedLang?Lt.get(this._localeCacheKey(this._loadedLang)):null)||Lt.get(this._localeCacheKey("en"))||null}_ensureLocale(t,e=!1){let r=this._localeCacheKey(t);if(Lt.has(r)){this._loadedLang=t,this._localeError=null,this._failedLocaleKeys.delete(r);return}if(!e&&this._failedLocaleKeys.has(r))return;this._failedLocaleKeys.delete(r);let a=He.get(r);if(!a){let n=this._localeBaseUrl(),o=async l=>{let c=`${n}/${encodeURIComponent(l)}.json${Ka}`,u=await fetch(c);if(!u.ok)throw new Error(`HTTP ${u.status} (${l}.json)`);return await u.json()};a=(async()=>{try{let l=await o(t);return Lt.set(r,l),l}catch(l){if(t!=="en"){let c=await o("en");return Lt.set(this._localeCacheKey("en"),c),c}throw l}finally{He.delete(r)}})(),He.set(r,a)}a.then(()=>{this._localeError=null,this._failedLocaleKeys.delete(r),this._lang===t&&(this._loadedLang=Lt.has(r)?t:"en"),this.requestUpdate()}).catch(n=>{this._failedLocaleKeys.add(r),this._localeError=W(n),this.requestUpdate()})}_needsConfigHydration(t){let e=Array.isArray(t.tent_contexts)&&t.tent_contexts.length>0,r=Array.isArray(t.phases)&&t.phases.length>0;return!e&&!r}_applyEffectiveConfig(t){if(this._config=t,!this._langManual&&t.language&&(this._lang=this._normalizeLang(t.language)),t.initial_tab&&di.includes(t.initial_tab)&&t.initial_tab===this._rawConfig.initial_tab&&(!this._restoredTabFromSession||t.initial_tab!=="diagnostics")&&(this._tab=t.initial_tab),typeof t.growbox=="string"&&t.growbox.trim()){let r=Be(t.growbox),n=this._tentContexts().findIndex(o=>o.entry_id===t.growbox||Be(o.name||"")===r);n>=0&&(this._selectedTentIdx=n)}let e=this._activeTent();if(!this._geneticsManual){let r=e?.genetics||t.active_genetics;r&&(this._genetics=r==="autoflower"?"autoflower":"photoperiod")}this._calcDirty||this._syncLiveIntoCalculators(),this._ensureLocale(this._lang)}async _hydrateFromBackend(){if(!this._hass||typeof this._hass.callWS!="function"||this._hydrated)return;let t=++this._hydrateSeq;this._hydrating=!0;try{let e={type:"kraut_control/field_guide_config"},r=this._rawConfig.language||this._hass.locale?.language||this._hass.language;typeof r=="string"&&r.trim()&&(e.language=r.trim()),this._rawConfig.growbox&&(e.growbox=this._rawConfig.growbox);let a=await this._hass.callWS(e);if(t!==this._hydrateSeq)return;if(this._hydrated=!0,a&&typeof a=="object"){let n={...a,...this._rawConfig,phases:this._rawConfig.phases??a.phases,substrates:this._rawConfig.substrates??a.substrates,tent_contexts:this._rawConfig.tent_contexts??a.tent_contexts,setup_advisor:this._rawConfig.setup_advisor??a.setup_advisor,active_entries:this._rawConfig.active_entries??a.active_entries,live_telemetry:this._rawConfig.live_telemetry??a.live_telemetry};this._applyEffectiveConfig(n),this._lastLiveSig=this._computeLiveSignature(this._hass)}}catch{if(t!==this._hydrateSeq)return;this._hydrated=!0}finally{t===this._hydrateSeq&&(this._hydrating=!1)}}setConfig(t){let e=String(this._rawConfig.growbox||"").trim();this._rawConfig=t||{},String(this._rawConfig.growbox||"").trim()!==e&&(this._restoredTabFromSession=!1,this._restoreSessionState()),this._hydrateSeq+=1,this._hydrating=!1,this._hydrated=!this._needsConfigHydration(this._rawConfig),this._applyEffectiveConfig(this._rawConfig),!this._hydrated&&this._hass&&this._hydrateFromBackend()}_computeLiveSignature(t){if(!t?.states)return"";let e=[];for(let r of this._tentContexts()){let a=r.entities;if(!a)continue;let n=[a.status,a.phase,a.temp,a.rh,a.vpd,a.dp_spread,a.condensation_risk,a.dli,a.ppfd,a.drying_eq,a.room_temp,a.room_rh];for(let o of a.zones||[])n.push(o.vwc,o.ec,o.ph,o.water_temp);for(let o of a.jars||[])n.push(o.rh);for(let o of n){if(!o)continue;let l=t.states[o],c=o===a.status?String(l?.attributes?.is_lights_on??""):"";e.push(`${o}=${l?.state??""}:${c}`)}}return e.join("|")}set hass(t){if(this._hass=t,!this._hydrated&&t&&!this._hydrating&&this._hydrateFromBackend(),!this._langManual&&t){let r=t.locale?.language||t.language;if(r){let a=this._normalizeLang(r);if(a!==this._lang){this._lang=a,this._calcDirty||this._syncLiveIntoCalculators(),this._ensureLocale(this._lang),this._lastLiveSig=this._computeLiveSignature(t);return}}}let e=this._computeLiveSignature(t);e!==this._lastLiveSig&&(this._lastLiveSig=e,this._calcDirty||this._syncLiveIntoCalculators(),this._liveTick+=1)}get hass(){return this._hass}getCardSize(){return 7}getGridOptions(){return{columns:"full",rows:"auto",min_columns:6}}_tentContexts(){return Array.isArray(this._config.tent_contexts)?this._config.tent_contexts:[]}_activeTent(){let t=this._tentContexts();if(!t.length)return null;let e=this._selectedTentIdx>=t.length||this._selectedTentIdx<0?0:this._selectedTentIdx;return t[e]}_readLive(t){return Dr(t,this._hass)}_docsUrl(t){let r=this._localeData()?.docs_lang||this._lang,a=String(this._config.docs_base_url||li).replace(/\/+$/,"");return`${/^https?:\/\//i.test(a)?a:li}/${r}/${t}`}_phases(){return Array.isArray(this._config.phases)&&this._config.phases.length>0?this._config.phases:Mr}_substrates(){return Array.isArray(this._config.substrates)&&this._config.substrates.length>0?this._config.substrates:Tr}_calcInputs(){return{dliMode:this._dliMode,ppfd:this._ppfd,targetDli:this._targetDli,hours:this._hours,airTemp:this._airTemp,rh:this._rh,leafOffset:this._leafOffset,nightTemp:this._nightTemp,roomTemp:this._roomTemp,roomRh:this._roomRh,ecVal:this._ecVal,tapEc:this._tapEc,baseEc:this._baseEc,mixLiters:this._mixLiters}}_allLiveEntries(){return this._tentContexts().map(t=>({name:t.name,phase:t.phase,live:this._readLive(t)}))}_allLiveZones(){let t=this._tentContexts(),e=t.length>=2,r=[];for(let a of t){let n=this._readLive(a);for(let o of n?.zones||[])r.push({...o,label:e&&a.name?`${a.name} \xB7 ${o.name}`:o.name})}return r}_hasReadableLiveValues(t){let e=t?this._readLive(t):null,r=this._config.live_telemetry||{};return[e?.temp??r.air_temp_c,e?.rh??r.rh_pct,e?.ppfd??r.ppfd,e?.roomTemp??r.room_temp_c,e?.roomRh??r.room_rh_pct].some(n=>typeof n=="number"&&Number.isFinite(n))}_hasAiTask(){return this._tentContexts().some(t=>!!(t.ai_task_entity&&t.entities?.status))}_hasSetupAdvisor(){return Array.isArray(this._config.setup_advisor)&&this._config.setup_advisor.length>0}_tabKeys(){let t=["diagnostics"];return this._hasAiTask()&&t.push("ai_check"),t.push("calculators","targets"),this._hasSetupAdvisor()&&t.push("setup"),t.push("chapters"),t}_activeSymptom(t){let e=Array.isArray(t.triage_zones)?t.triage_zones:[],r=e.find(n=>n.id===this._zoneId)||e[0];if(!r)return null;let a=Array.isArray(r.symptoms)?r.symptoms:[];return a.find(n=>n.id===this._symptomId)||a[0]||null}_askAiAboutSymptom(t){let e=this._activeTent(),r=this._localeData();!e||!r||(this._aiState(e).focus=Ne(t,r.ui),this._tab="ai_check",this._persistSessionState(),this._aiRev+=1,this.updateComplete.then(()=>{let a=this.shadowRoot?.getElementById("in-ai-focus");a&&typeof a.focus=="function"&&a.focus()}))}_syncLiveIntoCalculators(){let t=this._activeTent(),e=t?this._readLive(t):null,r=this._config.live_telemetry||{},a=(l,c,u,d)=>{let h=Math.round(l/d)*d;return Math.min(u,Math.max(c,Number(h.toFixed(2))))},n=!1,o=(l,c,u,d,h,g)=>{if(typeof c!="number"||!Number.isFinite(c))return;let b=a(c,u,d,h);l!==b&&(g(b),n=!0)};return o(this._airTemp,e?.temp??r.air_temp_c,14,34,.5,l=>{this._airTemp=l}),o(this._rh,e?.rh??r.rh_pct,30,85,1,l=>{this._rh=l}),o(this._leafOffset,e?.leafOffset??r.leaf_offset_c,-3,1,.5,l=>{this._leafOffset=l}),o(this._ppfd,e?.ppfd??r.ppfd,100,1400,10,l=>{this._ppfd=l}),o(this._hours,e?.hoursOn??r.hours_on,6,24,1,l=>{this._hours=l}),o(this._roomTemp,e?.roomTemp??r.room_temp_c,12,30,.5,l=>{this._roomTemp=l}),o(this._roomRh,e?.roomRh??r.room_rh_pct,25,85,1,l=>{this._roomRh=l}),n}_resetCalculatorsToLive(){this._calcDirty=!1,this._syncLiveIntoCalculators(),this._persistSessionState()}_setCalcSliderValue(t,e){switch(t){case"ppfd":this._ppfd=e;break;case"targetDli":this._targetDli=e;break;case"hours":this._hours=e;break;case"airTemp":this._airTemp=e;break;case"rh":this._rh=e;break;case"leafOffset":this._leafOffset=e;break;case"nightTemp":this._nightTemp=e;break;case"roomTemp":this._roomTemp=e;break;case"roomRh":this._roomRh=e;break;case"ecVal":this._ecVal=e;break;case"tapEc":this._tapEc=e;break;case"baseEc":this._baseEc=e;break;case"mixLiters":this._mixLiters=e;break}this._calcDirty=!0,this._persistSessionState()}async _runAiCheck(){let t=this._activeTent();if(!t||!t.entities?.status||!this._hass)return;let e=this._aiState(t);if(e.busy)return;let r=[...e.photos],a=new Set(r.map(n=>n.id));e.busy=!0,e.error=null,this._aiRev+=1;try{let n=[];for(let c of r){let u=await this._hass.callWS({type:"kraut_control/ai_upload_photo",data:c.base64});u?.media_content_id&&n.push({media_content_id:u.media_content_id,media_content_type:u.media_content_type||c.mimeType})}let o={};if(e.focus.trim()&&(o.focus=e.focus.trim()),e.selectedSections!==null){let c=this._availableAiSections(t),u=new Set(e.selectedSections),d=c.filter(h=>u.has(h));o.include_sections=d,o.include_statistics=d.includes("statistics"),c.includes("camera")&&(o.include_camera=d.includes("camera"))}n.length>0&&(o.attachments=n);let l=await this._hass.callWS({type:"call_service",domain:"kraut_control",service:"analyze_growbox",target:{entity_id:t.entities.status},service_data:o,return_response:!0});e.result=l?.response||l||null,e.photos=e.photos.filter(c=>!a.has(c.id))}catch(n){e.error=W(n)}finally{e.busy=!1,this._persistSessionState(),this._aiRev+=1}}_onTabKeydown(t){let r=t.currentTarget?.getAttribute("data-tab");if(!r)return;let a=this._tabKeys(),n=a.indexOf(r);if(n<0)return;let o=-1;if(t.key==="ArrowRight"?o=(n+1)%a.length:t.key==="ArrowLeft"?o=(n-1+a.length)%a.length:t.key==="Home"?o=0:t.key==="End"&&(o=a.length-1),o<0)return;t.preventDefault();let l=a[o];this._tab=l,this._persistSessionState(),this.updateComplete.then(()=>{let c=this.shadowRoot?.getElementById(`tab-${l}`);c instanceof HTMLElement&&c.focus()})}_onTentSelectChange(t){let e=t.target;if(!e)return;let r=Number(e.value);if(!Number.isInteger(r)||r<0)return;this._selectedTentIdx=r,this._calcDirty=!1;let a=this._activeTent();!this._geneticsManual&&a?.genetics&&(this._genetics=a.genetics==="autoflower"?"autoflower":"photoperiod"),this._syncLiveIntoCalculators(),this._persistSessionState()}willUpdate(){let t=this._tentContexts();t.length>0&&(this._selectedTentIdx>=t.length||this._selectedTentIdx<0)&&(this._selectedTentIdx=0);let e=this._localeData();if(!e){this._ensureLocale(this._lang);return}let r=e.triage_zones||[];if(r.length>0){let a=r.find(o=>o.id===this._zoneId)||r[0];a.id!==this._zoneId&&(this._zoneId=a.id);let n=a.symptoms||[];n.length>0&&!n.some(o=>o.id===this._symptomId)&&(this._symptomId=n[0].id)}this._tab==="calculators"&&!this._calcDirty&&this._syncLiveIntoCalculators()}render(){this._liveTick,this._aiRev;let t=this._localeData();if(!t)return this._localeError?p`
          <ha-card>
            <div class="hint" role="alert">
              Failed to load Field Guide translations (${this._localeError}).
              <button
                type="button"
                class="pill-btn"
                style="margin-left:8px"
                @click=${()=>this._ensureLocale(this._lang,!0)}
              >
                Retry
              </button>
            </div>
          </ha-card>
        `:p`<ha-card><div class="hint">Loading Kraut Field Guide…</div></ha-card>`;let e=this._lang,r=t.ui,a=this._tabKeys(),n=a.includes(this._tab)?this._tab:"diagnostics",o=this._activeTent(),l=this._readLive(o),c=m;if(n==="diagnostics"){let d=!!(o?.ai_task_entity&&o.entities?.status);c=ai({loc:t,zoneId:this._zoneId,symptomId:this._symptomId,docsUrl:g=>this._docsUrl(g),activeCtx:o,live:l,canAskAi:d,callbacks:{onSelectZone:(g,b)=>{this._zoneId=g,this._symptomId=b,this._persistSessionState()},onSelectSymptom:g=>{this._symptomId=g,this._persistSessionState()},onAskAiAboutSymptom:g=>{this._askAiAboutSymptom(g)}}}).template}else n==="ai_check"?c=Br({loc:t,activeCtx:o,aiState:o?this._aiState(o):null,activeSymptom:this._activeSymptom(t),callbacks:{onAiFocusInput:d=>{let h=this._activeTent();h&&(this._aiState(h).focus=d,this._persistSessionState(),this._aiRev+=1)},onSelectAiPrompt:d=>{let h=this._activeTent();h&&(this._aiState(h).focus=d,this._persistSessionState(),this._aiRev+=1,this.updateComplete.then(()=>{let g=this.shadowRoot?.getElementById("in-ai-focus");g&&typeof g.focus=="function"&&g.focus()}))},onToggleAiSection:d=>{let h=this._activeTent();h&&this._toggleAiSection(h,d)},onAddAiPhotos:d=>{let h=this._activeTent();h&&this._addAiPhotos(h,d)},onRemoveAiPhoto:d=>{let h=this._activeTent();h&&this._removeAiPhoto(h,d)},onRunAiCheck:()=>{this._runAiCheck()}}}):n==="calculators"?c=Yr({loc:t,calcKind:this._calcKind,inputs:this._calcInputs(),activeCtx:o,hasLive:this._hasReadableLiveValues(o),calcDirty:this._calcDirty,live:l,callbacks:{onSelectCalcKind:d=>{this._calcKind=d,this._persistSessionState()},onSliderInput:(d,h)=>this._setCalcSliderValue(d,h),onSelectDliMode:d=>{this._dliMode=d,this._persistSessionState()},onSelectHoursPreset:d=>{this._hours=d,this._calcDirty=!0,this._persistSessionState()},onResetLive:()=>this._resetCalculatorsToLive()}}):n==="targets"?c=oi({loc:t,lang:e,config:this._config,genetics:this._genetics,phaseMetric:this._phaseChartMetric,phases:this._phases(),substrates:this._substrates(),activeCtx:o,live:l,liveEntries:this._allLiveEntries(),allLiveZones:this._allLiveZones(),callbacks:{onSelectPhaseMetric:d=>{this._phaseChartMetric=d,this._persistSessionState()},onSelectGenetics:d=>{this._genetics=d,this._geneticsManual=!0,this._persistSessionState()}}}):n==="setup"?c=ni({loc:t,lang:e,reports:this._config.setup_advisor||[],recipesUrl:this._config.hardware_recipes_url||za,docsUrl:d=>this._docsUrl(d),callbacks:{onScrollToRecommendation:d=>{this.shadowRoot?.getElementById(d)?.scrollIntoView?.({behavior:"smooth",block:"center"})}}}):c=ei({loc:t,handbookMode:this._handbookMode,search:this._search,glossaryCategoryIdx:this._glossaryCategoryIdx,docsUrl:d=>this._docsUrl(d),callbacks:{onSelectHandbookMode:d=>{this._handbookMode=d,this._persistSessionState()},onSearchInput:d=>{this._search=d,this._persistSessionState()},onSelectGlossaryCategory:d=>{this._glossaryCategoryIdx=d,this._persistSessionState()}}});let u=this._tentContexts();return p`
      <ha-card>
        <div class="header">
          <div>
            <div class="title">${r.title}</div>
            <div class="subtitle">${r.subtitle}</div>
          </div>
          <div class="header-controls">
            ${u.length>=2?p`
                  <select
                    id="sel-tent"
                    class="tent-select kc-select"
                    aria-label=${r.tent_selector_label}
                    .value=${String(this._selectedTentIdx)}
                    @change=${this._onTentSelectChange}
                  >
                    ${u.map((d,h)=>p`
                        <option
                          value=${h}
                          ?selected=${h===this._selectedTentIdx}
                        >
                          ${d.name}
                        </option>
                      `)}
                  </select>
                `:m}
            <div
              class="lang-switch"
              role="group"
              aria-label=${r.lang_selector_label||"Language"}
            >
              ${this._availableLocales().map(d=>p`
                  <button
                    type="button"
                    class="lang-btn ${e===d?"active":""}"
                    aria-pressed=${e===d?"true":"false"}
                    data-lang=${d}
                    @click=${()=>{this._lang=d,this._langManual=!0,this._ensureLocale(d),this._persistSessionState()}}
                  >
                    ${d.toUpperCase()}
                  </button>
                `)}
            </div>
          </div>
        </div>
        <div class="tab-bar" role="tablist">
          ${a.map(d=>{let h=n===d;return p`
              <button
                type="button"
                class="tab-btn ${h?"active":""}"
                id=${`tab-${d}`}
                role="tab"
                aria-selected=${h?"true":"false"}
                aria-controls=${`panel-${d}`}
                tabindex=${h?"0":"-1"}
                data-tab=${d}
                @click=${()=>{this._tab=d,this._persistSessionState()}}
                @keydown=${this._onTabKeydown}
              >
                ${r.tabs[d]}
              </button>
            `})}
        </div>
        <div
          id=${`panel-${n}`}
          role="tabpanel"
          aria-labelledby=${`tab-${n}`}
        >
          ${c}
        </div>
        <div class="card-footer">
          <span>${r.footer_prefix}</span>
          <a
            class="footer-link"
            href="https://github.com/sponsors/manndreas"
            target="_blank"
            rel="noopener noreferrer"
            >${r.footer_sponsors}</a
          >
          <span>·</span>
          <a
            class="footer-link"
            href="https://ko-fi.com/manndreas"
            target="_blank"
            rel="noopener noreferrer"
            >${r.footer_kofi}</a
          >
        </div>
      </ha-card>
    `}};J("kraut-control-field-guide-card",Ue);it({type:"kraut-control-field-guide-card",name:"KrautControl Field Guide",description:"Bilingual (EN/DE) interactive leaf-symptom triage, auto-live PPFD/DLI & Leaf-VPD calculators, setup advisor, and growing reference.",preview:!0});var Ge=class extends Y{constructor(){super();this._hass=null;this._lastFetchKey="";this._fetchSeq=0;this._retryAfterMs=0;this._config={},this._data=null,this._loading=!1,this._error=null}static{this.styles=[at,Z`
      ha-card {
        padding: 14px 16px;
        color: var(--primary-text-color);
        background: var(--kc-surface-card);
      }
      .pt-header {
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 8px;
        flex-wrap: wrap;
        margin-bottom: 10px;
        padding-bottom: 8px;
        border-bottom: 1px solid var(--kc-divider);
      }
      .pt-heading {
        font-size: var(--kc-card-title-size, 1rem);
        font-weight: 600;
        display: inline-flex;
        align-items: center;
        gap: 6px;
      }
      .pt-tent-badge {
        display: inline-block;
        padding: 3px 9px;
        border-radius: var(--kc-radius-pill);
        font-size: var(--kc-font-xs);
        font-weight: 600;
        background: var(--kc-surface-subtle);
        color: var(--secondary-text-color);
        border: 1px solid var(--kc-divider);
      }
      .pt-summary {
        font-size: var(--kc-font-m);
        line-height: var(--kc-lh-normal);
        margin-bottom: 8px;
      }
      .pt-targets {
        display: inline-block;
        padding: 2px 7px;
        border-radius: var(--kc-radius-s);
        font-family: var(--code-font-family, monospace);
        font-size: var(--kc-font-s);
        background: var(--kc-surface-subtle);
      }
      .pt-deviations {
        margin: 8px 0 10px;
        padding: 8px 10px;
        border-radius: var(--kc-radius-s);
        border: 1px solid
          color-mix(in srgb, var(--warning-color, #ff9800) 45%, transparent);
        background: color-mix(
          in srgb,
          var(--warning-color, #ff9800) 8%,
          transparent
        );
        font-size: var(--kc-font-s);
        line-height: var(--kc-lh-normal);
      }
      .pt-list {
        margin: 6px 0 10px;
        padding-left: 18px;
        font-size: var(--kc-font-m);
        line-height: var(--kc-lh-normal);
      }
      .pt-list li {
        margin-bottom: 4px;
      }
      .pt-footer {
        display: flex;
        justify-content: space-between;
        align-items: center;
        flex-wrap: wrap;
        gap: 8px;
        padding-top: 8px;
        border-top: 1px solid var(--kc-divider);
        font-size: var(--kc-font-s);
      }
      .pt-link {
        color: var(--primary-color, #03a9f4);
        font-weight: 600;
        text-decoration: none;
      }
      .pt-link:hover {
        text-decoration: underline;
      }
      .pt-hint {
        font-size: var(--kc-font-m);
        color: var(--secondary-text-color);
      }
      .pt-error {
        font-size: var(--kc-font-m);
        color: var(--error-color, #d9534f);
      }
    `]}static{this.properties={_config:{state:!0},_data:{state:!0},_loading:{state:!0},_error:{state:!0}}}static getStubConfig(){return{type:"custom:kraut-control-phase-tip-card",show_header:!0}}setConfig(t){this._config=t||{},this._lastFetchKey="",this._retryAfterMs=0,this._hass&&this._maybeRefresh()}set hass(t){this._hass=t,t&&this._maybeRefresh()}get hass(){return this._hass}getCardSize(){return 4}getGridOptions(){return{columns:12,rows:"auto"}}_resolvedLang(){return this._config.language||this._hass?.locale?.language||this._hass?.language||"en"}_computeWatchKey(){let t=this._resolvedLang(),e=this._config.growbox||"",r=this._config.entity||"",a=this._hass?.states,n=this._data?.phase_entity_id||r,o=this._data?.status_entity_id||"",l=n&&a?a[n]?.state??"":"",c=o&&a?String(a[o]?.attributes?.phase??""):"";return`${t}|${e}|${r}|${l}|${c}`}async _maybeRefresh(){if(!this._hass||typeof this._hass.callWS!="function")return;let t=this._computeWatchKey();if(t===this._lastFetchKey&&(this._data!==null||this._loading||Date.now()<this._retryAfterMs))return;this._lastFetchKey=t;let e=++this._fetchSeq;this._loading=!0,this._error=null;try{let r={type:"kraut_control/phase_tip",language:this._resolvedLang()};this._config.growbox&&(r.growbox=this._config.growbox),this._config.entity&&(r.entity_id=this._config.entity);let a=await this._hass.callWS(r);if(e!==this._fetchSeq)return;this._data=a,this._retryAfterMs=0,this._lastFetchKey=this._computeWatchKey()}catch(r){if(e!==this._fetchSeq)return;this._error=W(r),this._retryAfterMs=Date.now()+15e3}finally{e===this._fetchSeq&&(this._loading=!1)}}render(){if(this._error)return p`
        <ha-card>
          <div class="pt-error" role="alert">${this._error}</div>
        </ha-card>
      `;if(!this._data)return p`
        <ha-card>
          <div class="pt-hint">
            ${this._loading?"Loading KrautControl phase tip\u2026":"Waiting for KrautControl\u2026"}
          </div>
        </ha-card>
      `;if(!this._data.found)return p`
        <ha-card>
          <div class="pt-hint">
            ${this._data.empty_message||"No active KrautControl growbox found."}
          </div>
        </ha-card>
      `;let t=this._data,e=this._config.show_header!==!1,r=Array.isArray(t.deviations)?t.deviations:[],a=Array.isArray(t.tips)?t.tips:[],n=Array.isArray(t.substrate_tips)?t.substrate_tips:[];return p`
      <ha-card>
        ${e?p`
              <div class="pt-header">
                <div class="pt-heading">📖 ${t.heading}</div>
                ${t.growbox?p`<span class="pt-tent-badge">${t.growbox}</span>`:m}
              </div>
            `:m}

        <div class="pt-summary">
          <strong>${t.phase_title}</strong>
          ${t.targets_summary?p` · ${t.targets_label}:
                <span class="pt-targets">${t.targets_summary}</span>`:m}
        </div>

        ${r.length>0?p`
              <div class="pt-deviations">
                <em>${t.deviates_label}:</em>
                ${r.map((o,l)=>p`
                    ${l>0?" \xB7 ":" "}
                    ${o.label} <code>${o.configured}</code>
                    (${t.rec_short} <code>${o.recommended}</code>,
                    ${o.source})
                  `)}
              </div>
            `:m}

        <ul class="pt-list">
          ${a.map(o=>p`<li>${o}</li>`)}
          ${n.map(o=>p`
              <li>
                <strong>
                  ${o.label} (${o.name}, VWC <code>${o.vwc_band}%</code>):
                </strong>
                ${o.tip}
              </li>
            `)}
        </ul>

        ${t.chapter_url&&t.chapter_label&&/^https?:\/\//i.test(t.chapter_url)?p`
              <div class="pt-footer">
                <a
                  class="pt-link"
                  href=${t.chapter_url}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  ${t.chapter_label} ↗
                </a>
              </div>
            `:m}
      </ha-card>
    `}};J("kraut-control-phase-tip-card",Ge);it({type:"kraut-control-phase-tip-card",name:"KrautControl Phase Tip",description:"Live contextual phase targets, custom-recipe deviations, and substrate tips that update automatically on phase changes.",preview:!0});var q=1440,At=4,Qt=592,lt=7,ht=26,pi=18;function Xt(s,i){if(!Number.isFinite(i)||i<=0)return[];let t=(s%q+q)%q;if(i>=q)return[{startMin:0,endMin:q}];let e=t+i;return e<=q?[{startMin:t,endMin:e}]:[{startMin:t,endMin:q},{startMin:0,endMin:e-q}]}function Ha(s,i){let t=(s%q+q)%q,e=(i%q+q)%q,r=t===e?q:(e-t+q)%q;return Xt(t,r)}function Ba(s){let i=s.mode??"normal",t=s.quiet_hours_enabled?Ha(s.quiet_hours_start_minutes??1320,s.quiet_hours_end_minutes??420):[];if(i==="continuous_dark")return{litSegments:[],sunriseSegments:[],sunsetSegments:[],purgeSegments:[],quietSegments:t};if(i==="continuous_light")return{litSegments:[{startMin:0,endMin:q}],sunriseSegments:[],sunsetSegments:[],purgeSegments:[],quietSegments:t};let e=s.lights_on_minutes??360,a=Math.max(0,Math.min(24,s.hours_on??18))*60,n=Xt(e,a),o=Math.min(a/2,Math.max(0,s.sunrise_ramp_minutes??0)),l=Math.min(a/2,Math.max(0,s.sunset_ramp_minutes??0)),c=Math.min(a,Math.max(0,s.pre_dark_purge_minutes??0)),u=s.is_dimmable&&o>0?Xt(e,o):[],d=s.is_dimmable&&l>0?Xt(e+a-l,l):[],h=c>0?Xt(e+a-c,c):[];return{litSegments:n,sunriseSegments:u,sunsetSegments:d,purgeSegments:h,quietSegments:t}}function Ua(s){let i=Math.max(0,Math.round(s)),t=Math.floor(i/60),e=i%60;return t<=0?`${e} min`:e===0?`${t} h`:`${t} h ${e} min`}function Ga(s,i,t){let e=s.server_local_minutes??0,r=typeof t=="number"&&Number.isFinite(t)?t:s.server_now_utc?Date.parse(s.server_now_utc):Number.NaN;if(!Number.isFinite(r))return(e%q+q)%q;let a=Math.max(0,(i-r)/6e4);return((e+a)%q+q)%q}function Wa(s,i){if(s.mode!=="normal")return null;if(s.next_transition_utc){let t=Date.parse(s.next_transition_utc);if(Number.isFinite(t))return Math.max(0,(t-i)/6e4)}return s.minutes_until_transition??null}function ct(s){let i=Math.max(0,Math.min(q,s));return At+i/q*Qt}function Rt(s){let i=(Math.floor(s)%q+q)%q,t=String(Math.floor(i/60)).padStart(2,"0"),e=String(i%60).padStart(2,"0");return`${t}:${e}`}function qa(s,i){let t=e=>Number.isInteger(e)?String(e):String(Number(e.toFixed(1)));return`${t(s)}/${t(i)}`}function Va(s){let i=t=>{if(t.length===0)return"";let e=t[0],r=t[t.length-1];return`${Rt(e.startMin)}\u2013${Rt(r.endMin)}`};return[i(s.sunriseSegments),i(s.sunsetSegments)].filter(Boolean).join(" \xB7 ")}function Za(s,i){let t=String(s||"").trim().toLowerCase();return t?t==="autoflower"?i?.genetics_autoflower??"Autoflower":t==="photoperiod"?i?.genetics_photoperiod??"Photoperiod":s?String(s):null:null}function Ya(s){if(!s.has_grow_light)return null;let i=s.labels??{},t=typeof s.actual_light_is_on=="boolean"?s.actual_light_is_on:!!s.is_lights_on,r=[t?i.state_on??"On":i.state_off??"Off"];if(t&&s.is_dimmable&&typeof s.current_light_pct=="number"&&Number.isFinite(s.current_light_pct)&&s.current_light_pct>0&&r.push(`${Math.round(s.current_light_pct)}%`),typeof s.current_light_power_w=="number"&&Number.isFinite(s.current_light_power_w)&&(t||s.current_light_power_w>=.5)){let a=s.current_light_power_w>=10?Math.round(s.current_light_power_w).toString():s.current_light_power_w.toFixed(1);r.push(`${a} W`)}return{isOn:t,text:r.join(" \xB7 ")}}var We=class extends Y{constructor(){super();this._hass=null;this._lastFetchKey="";this._fetchSeq=0;this._retryAfterMs=0;this._fetchedAtMs=null;this._timerId=null;this._config={},this._data=null,this._loading=!1,this._error=null,this._nowMs=Date.now()}static{this.styles=[at,Z`
      ha-card {
        padding: 14px 16px 12px;
        color: var(--primary-text-color);
        background: var(--kc-surface-card);
      }
      .lc-header {
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 8px;
        flex-wrap: wrap;
        margin-bottom: 10px;
        padding-bottom: 8px;
        border-bottom: 1px solid var(--kc-divider);
      }
      .lc-title {
        font-size: var(--kc-card-title-size, 1rem);
        font-weight: 600;
        display: inline-flex;
        align-items: center;
        gap: 6px;
      }
      .lc-header-badges {
        display: inline-flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 6px;
      }
      .lc-tent-badge {
        padding: 3px 9px;
        border-radius: var(--kc-radius-pill);
        font-size: var(--kc-font-xs);
        font-weight: 600;
        background: var(--kc-surface-subtle);
        color: var(--secondary-text-color);
        border: 1px solid var(--kc-divider);
      }
      .lc-genetics-badge {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        padding: 3px 9px;
        border-radius: var(--kc-radius-pill);
        font-size: var(--kc-font-xs);
        font-weight: 600;
        background: color-mix(in srgb, #10b981 12%, transparent);
        border: 1px solid color-mix(in srgb, #10b981 36%, transparent);
        color: var(--primary-text-color);
      }
      .lc-genetics-badge.is-auto {
        background: color-mix(in srgb, #8b5cf6 12%, transparent);
        border-color: color-mix(in srgb, #8b5cf6 38%, transparent);
      }
      .lc-genetics-badge ha-icon,
      .lc-chip.is-genetics ha-icon {
        --mdc-icon-size: 14px;
      }
      .lc-chip.is-genetics {
        background: color-mix(in srgb, #10b981 12%, transparent);
        border-color: color-mix(in srgb, #10b981 36%, transparent);
        color: var(--primary-text-color);
      }
      .lc-chip.is-genetics.is-auto {
        background: color-mix(in srgb, #8b5cf6 12%, transparent);
        border-color: color-mix(in srgb, #8b5cf6 38%, transparent);
      }
      .lc-status-row {
        display: flex;
        justify-content: space-between;
        align-items: baseline;
        flex-wrap: wrap;
        gap: 6px 12px;
        margin-bottom: 8px;
        font-size: 0.95rem;
        line-height: var(--kc-lh-tight);
      }
      .lc-phase-pill {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        font-weight: 600;
      }
      .lc-phase-pill.is-day {
        color: color-mix(in srgb, var(--warning-color, #d97706) 72%, var(--primary-text-color));
      }
      .lc-phase-pill.is-dark {
        color: color-mix(in srgb, var(--info-color, #5c6bc0) 68%, var(--primary-text-color));
      }
      .lc-countdown {
        color: var(--secondary-text-color);
        font-variant-numeric: tabular-nums;
        font-size: var(--kc-font-m);
      }
      .lc-countdown strong {
        color: var(--primary-text-color);
      }
      .lc-timeline {
        width: 100%;
      }
      .lc-now-track {
        position: relative;
        height: 18px;
        margin-bottom: 2px;
      }
      .lc-now-lbl {
        position: absolute;
        top: 0;
        font-size: var(--kc-font-xs);
        font-weight: 700;
        line-height: 1.25;
        color: var(--primary-text-color);
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
        transform: translateX(-50%);
      }
      .lc-now-lbl.is-start {
        transform: translateX(0);
      }
      .lc-now-lbl.is-end {
        transform: translateX(-100%);
      }
      .lc-svg-wrap {
        width: 100%;
        overflow: hidden;
      }
      svg.lc-svg {
        display: block;
        width: 100%;
        height: auto;
      }
      .lc-axis-row {
        display: flex;
        justify-content: space-between;
        align-items: center;
        margin-top: 3px;
        font-size: var(--kc-font-xs);
        line-height: 1.2;
        color: var(--secondary-text-color);
        font-variant-numeric: tabular-nums;
      }
      .lc-badges {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
        margin-top: 10px;
      }
      .lc-chip {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        padding: 4px 10px;
        border-radius: var(--kc-radius-pill);
        font-size: var(--kc-font-xs);
        font-weight: 600;
        line-height: 1.3;
        background: var(--kc-surface-subtle);
        color: var(--secondary-text-color);
        border: 1px solid var(--kc-divider);
      }
      .lc-chip.is-guard {
        background: color-mix(in srgb, #5c6bc0 14%, transparent);
        border-color: color-mix(in srgb, #5c6bc0 45%, transparent);
        color: var(--primary-text-color);
      }
      .lc-chip.is-purge {
        background: color-mix(in srgb, #00acc1 14%, transparent);
        border-color: color-mix(in srgb, #00acc1 45%, transparent);
        color: var(--primary-text-color);
      }
      .lc-chip.is-warn {
        background: color-mix(
          in srgb,
          var(--warning-color, #ff9800) 14%,
          transparent
        );
        border-color: color-mix(
          in srgb,
          var(--warning-color, #ff9800) 48%,
          transparent
        );
        color: var(--primary-text-color);
      }
      .lc-chip.is-danger {
        background: color-mix(
          in srgb,
          var(--error-color, #e53935) 14%,
          transparent
        );
        border-color: color-mix(
          in srgb,
          var(--error-color, #e53935) 50%,
          transparent
        );
        color: var(--error-color, #e53935);
      }
      .lc-chip.is-lamp {
        color: var(--primary-text-color);
        font-variant-numeric: tabular-nums;
      }
      .lc-chip.is-lamp.is-on {
        background: color-mix(in srgb, #f59e0b 12%, transparent);
        border-color: color-mix(in srgb, #f59e0b 38%, transparent);
      }
      .lc-chip ha-icon {
        --mdc-icon-size: 15px;
        color: var(--secondary-text-color);
      }
      .lc-chip.is-lamp.is-on ha-icon {
        color: #f59e0b;
      }
      .lc-dot {
        width: 8px;
        height: 8px;
        border-radius: 50%;
        display: inline-block;
        flex-shrink: 0;
      }
      .lc-hint {
        font-size: var(--kc-font-m);
        color: var(--secondary-text-color);
      }
      .lc-error {
        font-size: var(--kc-font-m);
        color: var(--error-color, #d9534f);
      }
    `]}static{this.properties={_config:{state:!0},_data:{state:!0},_loading:{state:!0},_error:{state:!0},_nowMs:{state:!0}}}static getStubConfig(){return{type:"custom:kraut-control-light-cycle-card",show_header:!0}}connectedCallback(){super.connectedCallback(),this._timerId===null&&(this._timerId=setInterval(()=>{if(this._nowMs=Date.now(),this._data?.next_transition_utc){let t=Date.parse(this._data.next_transition_utc);Number.isFinite(t)&&this._nowMs>=t+2e3&&(this._lastFetchKey="",this._maybeRefresh())}},3e4),this._timerId?.unref?.())}disconnectedCallback(){super.disconnectedCallback(),this._timerId!==null&&(clearInterval(this._timerId),this._timerId=null)}setConfig(t){this._config=t||{},this._lastFetchKey="",this._retryAfterMs=0,this._hass&&this._maybeRefresh()}set hass(t){this._hass=t,t&&this._maybeRefresh()}get hass(){return this._hass}getCardSize(){return 2}getGridOptions(){return{columns:12,rows:"auto"}}_resolvedLang(){return this._config.language||this._hass?.locale?.language||this._hass?.language||"en"}_computeWatchKey(){let t=this._resolvedLang(),e=this._config.growbox||"",r=this._config.entity||"",a=this._hass?.states,n=this._data?.phase_entity_id||"",o=this._data?.status_entity_id||r,l=this._data?.next_transition_entity_id||"",c=this._data?.quiet_hours_entity_id||"",u=this._data?.grow_light_entity_id||"",d=this._data?.light_power_sensor_entity_id||"",h=n&&a?a[n]?.state??"":"",g=o&&a?a[o]?.state??"":"",b=o&&a?String(a[o]?.attributes?.is_lights_on??""):"",f=l&&a?a[l]?.state??"":"",y=c&&a?a[c]?.state??"":"",L=u&&a?a[u]?.state??"":"",S=d&&a?a[d]?.state:void 0,R=S!==void 0?Number(S):NaN,$=Number.isFinite(R)?String(Math.round(R*2)/2):S??"";return`${t}|${e}|${r}|${h}|${g}|${b}|${f}|${y}|${L}|${$}`}async _maybeRefresh(){if(!this._hass||typeof this._hass.callWS!="function")return;let t=this._computeWatchKey();if(t===this._lastFetchKey&&(this._data!==null||this._loading||Date.now()<this._retryAfterMs))return;this._lastFetchKey=t;let e=++this._fetchSeq;this._loading=!0,this._error=null;try{let r={type:"kraut_control/light_cycle",language:this._resolvedLang()};this._config.growbox&&(r.growbox=this._config.growbox),this._config.entity&&(r.entity_id=this._config.entity);let a=await this._hass.callWS(r);if(e!==this._fetchSeq)return;this._data=a;let n=Date.now();this._fetchedAtMs=n,this._nowMs=n,this._retryAfterMs=0,this._lastFetchKey=this._computeWatchKey()}catch(r){if(e!==this._fetchSeq)return;this._error=W(r),this._retryAfterMs=Date.now()+15e3}finally{e===this._fetchSeq&&(this._loading=!1)}}_lbl(t,e){return this._data?.labels?.[t]??e}_renderTimelineSvg(t,e,r){let a=`lc-clip-${t.entry_id||"default"}`,n=ct(r),o=Math.max(0,Math.min(100,r/q*100)),l=Rt(r),c=o<8?"is-start":o>92?"is-end":"",u=this._lbl("ramp_label","Sunrise/Sunset ramp");return p`
      <div class="lc-timeline">
        <div class="lc-now-track" aria-hidden="true">
          <span
            class="lc-now-lbl ${c}"
            style="left:${o.toFixed(2)}%"
          >
            ${l}
          </span>
        </div>
        <div class="lc-svg-wrap">
          <svg
            class="lc-svg"
            viewBox="0 0 600 40"
            role="img"
            aria-label="${this._lbl("heading","24h Light Cycle")}"
          >
            <defs>
              <clipPath id="${a}">
                <rect
                  x="${At}"
                  y="${lt}"
                  width="${Qt}"
                  height="${ht}"
                  rx="7"
                  ry="7"
                ></rect>
              </clipPath>
              <linearGradient id="lc-lit-grad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color="#fbbf24"></stop>
                <stop offset="100%" stop-color="#f59e0b"></stop>
              </linearGradient>
              <linearGradient id="lc-sunrise-grad" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stop-color="#312e81" stop-opacity="0.92"></stop>
                <stop offset="48%" stop-color="#ea580c" stop-opacity="0.72"></stop>
                <stop offset="100%" stop-color="#fbbf24" stop-opacity="0"></stop>
              </linearGradient>
              <linearGradient id="lc-sunset-grad" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stop-color="#f59e0b" stop-opacity="0"></stop>
                <stop offset="52%" stop-color="#ea580c" stop-opacity="0.72"></stop>
                <stop offset="100%" stop-color="#312e81" stop-opacity="0.92"></stop>
              </linearGradient>
            </defs>

            <!-- Dark-period base track -->
            <g clip-path="url(#${a})">
              <rect
                x="${At}"
                y="${lt}"
                width="${Qt}"
                height="${ht}"
                fill="#263159"
              ></rect>

              <!-- Lit segments (supports overnight wrap) -->
              ${e.litSegments.map(d=>{let h=ct(d.startMin),g=Math.max(1,ct(d.endMin)-h);return X`<rect x="${h}" y="${lt}" width="${g}" height="${ht}" fill="url(#lc-lit-grad)"></rect>`})}

              <!-- Sunrise ramp overlay (enforces visual minimum width for 15-20 min ramps, W-08) -->
              ${e.sunriseSegments.map(d=>{let h=ct(d.startMin),g=ct(d.endMin)-h,b=At+Qt-h,f=Math.min(b,Math.max(pi,g)),y=`${Rt(d.startMin)}\u2013${Rt(d.endMin)}`;return X`<rect x="${h}" y="${lt}" width="${f}" height="${ht}" fill="url(#lc-sunrise-grad)"><title>${u}: ${y}</title></rect>`})}

              <!-- Sunset ramp overlay -->
              ${e.sunsetSegments.map(d=>{let h=ct(d.endMin),g=h-ct(d.startMin),b=h-At,f=Math.min(b,Math.max(pi,g)),y=Math.max(At,h-f),L=`${Rt(d.startMin)}\u2013${Rt(d.endMin)}`;return X`<rect x="${y}" y="${lt}" width="${f}" height="${ht}" fill="url(#lc-sunset-grad)"><title>${u}: ${L}</title></rect>`})}

              <!-- Pre-Dark Purge band (top ribbon before lights-off) -->
              ${e.purgeSegments.map(d=>{let h=ct(d.startMin),g=Math.max(4,ct(d.endMin)-h);return X`<rect x="${h}" y="${lt}" width="${g}" height="6" fill="#00acc1" fill-opacity="0.95"></rect>`})}

              <!-- Quiet hours overlay (bottom ribbon) -->
              ${e.quietSegments.map(d=>{let h=ct(d.startMin),g=Math.max(3,ct(d.endMin)-h);return X`<rect x="${h}" y="${lt+ht-5}" width="${g}" height="5" fill="#9575cd" fill-opacity="0.92"></rect>`})}
            </g>

            <!-- Subtle outer border -->
            <rect
              x="${At}"
              y="${lt}"
              width="${Qt}"
              height="${ht}"
              rx="7"
              ry="7"
              fill="none"
              stroke="var(--divider-color, rgba(127, 127, 127, 0.35))"
              stroke-width="1"
            ></rect>

            <!-- Hour grid ticks -->
            ${[0,360,720,1080,1440].map(d=>{let h=ct(d);return X`
                <line x1="${h}" y1="${lt+ht}" x2="${h}" y2="${lt+ht+5}" stroke="var(--divider-color, rgba(127, 127, 127, 0.55))" stroke-width="1"></line>
              `})}

            <!-- Live wall-clock marker -->
            <line
              x1="${n}"
              y1="${lt-3}"
              x2="${n}"
              y2="${lt+ht+4}"
              stroke="var(--primary-text-color, #111)"
              stroke-width="2"
            ></line>
            <circle
              cx="${n}"
              cy="${lt-3}"
              r="3.5"
              fill="var(--primary-color, #03a9f4)"
              stroke="var(--ha-card-background, #fff)"
              stroke-width="1.5"
            ></circle>
          </svg>
        </div>
        <!-- HTML hour axis labels: never shrink with SVG width (W-09) -->
        <div class="lc-axis-row" aria-hidden="true">
          <span>00:00</span>
          <span>06:00</span>
          <span>12:00</span>
          <span>18:00</span>
          <span>24:00</span>
        </div>
      </div>
    `}render(){if(this._error)return p`
        <ha-card>
          <div class="lc-error">${this._error}</div>
        </ha-card>
      `;if(!this._data)return p`
        <ha-card>
          <div class="lc-hint">
            ${this._loading?"Loading light cycle\u2026":"Waiting for KrautControl\u2026"}
          </div>
        </ha-card>
      `;if(!this._data.found)return p`
        <ha-card>
          <div class="lc-hint">
            ${this._data.empty_message||"No active KrautControl growbox found."}
          </div>
        </ha-card>
      `;let t=this._data,e=this._config.show_header!==!1,r=t.mode??"normal",a=Ba(t),n=Ga(t,this._nowMs,this._fetchedAtMs),o=qa(t.hours_on??0,t.hours_off??24),l=Wa(t,this._nowMs),c,u=m;if(r==="continuous_dark")c=`\u{1F319} ${this._lbl("continuous_dark","Continuous dark (0/24) \u2014 no scheduled switch")}`;else if(r==="continuous_light")c=`\u2600\uFE0F ${this._lbl("continuous_light","Continuous light (24/0) \u2014 no scheduled switch")}`;else{let R=!!t.is_lights_on,$=R?`\u2600\uFE0F ${this._lbl("day_period","Day period")}`:t.dark_period_light_leak_guard?`\u{1F6E1}\uFE0F ${this._lbl("dark_period_protected","Dark period protected")}`:`\u{1F319} ${this._lbl("dark_period","Dark period")}`,C=R&&t.is_dimmable&&typeof t.current_light_pct=="number"&&t.current_light_pct>0?` \xB7 ${Math.round(t.current_light_pct)}%`:"";c=`${$} (${o})${C}`;let j=t.next_transition_local||(t.next_transition_action==="off"?t.lights_off_time:t.lights_on_time)||"";if(j){let F=(t.next_transition_action==="off"?this._lbl("lights_off_at","Lights off at {time}"):this._lbl("lights_on_at","Lights on at {time}")).replace("{time}",j),T=l!==null?this._lbl("in_duration","in {duration}").replace("{duration}",Ua(l)):"";u=p`
          <span class="lc-countdown">
            <strong>${F}</strong>${T?` (${T})`:""}
          </span>
        `}}let d=Math.round(t.sunrise_ramp_minutes??0),h=Math.round(t.sunset_ramp_minutes??0),g=r==="normal"&&!!t.is_dimmable&&(d>0||h>0),b=d>0&&h>0&&d!==h?`${d} / ${h} min`:`${d>0?d:h} min`,f=r==="normal"&&(t.pre_dark_purge_minutes??0)>0,y=Ya(t),L=Za(t.genetics_type,t.labels),S=String(t.genetics_type||"").trim().toLowerCase()==="autoflower";return p`
      <ha-card>
        ${e?p`
              <div class="lc-header">
                <div class="lc-title">
                  ☀️ ${this._lbl("heading","24h Light Cycle")}
                </div>
                <div class="lc-header-badges">
                  ${L?p`
                        <span
                          class="lc-genetics-badge ${S?"is-auto":""}"
                          data-genetics-badge="true"
                          data-genetics-type=${String(t.genetics_type||"")}
                        >
                          <ha-icon
                            icon=${S?"mdi:sprout":"mdi:sun-clock-outline"}
                          ></ha-icon>
                          ${L}
                        </span>
                      `:m}
                  ${t.growbox?p`<span class="lc-tent-badge">${t.growbox}</span>`:m}
                </div>
              </div>
            `:m}

        <div class="lc-status-row">
          <span
            class="lc-phase-pill ${r==="continuous_light"||t.is_lights_on?"is-day":"is-dark"}"
          >
            ${c}
          </span>
          ${u}
        </div>

        ${this._renderTimelineSvg(t,a,n)}

        <div class="lc-badges">
          ${!e&&L?p`
                <span
                  class="lc-chip is-genetics ${S?"is-auto":""}"
                  data-genetics-badge="true"
                  data-genetics-type=${String(t.genetics_type||"")}
                >
                  <ha-icon
                    icon=${S?"mdi:sprout":"mdi:sun-clock-outline"}
                  ></ha-icon>
                  ${L}
                </span>
              `:m}
          ${y?p`
                <span
                  class="lc-chip is-lamp ${y.isOn?"is-on":""}"
                >
                  <ha-icon
                    icon="${y.isOn?"mdi:lightbulb-on-outline":"mdi:lightbulb-outline"}"
                  ></ha-icon>
                  ${this._lbl("lamp_label","Lamp")}: ${y.text}
                </span>
              `:m}
          ${r==="normal"&&t.lights_on_time&&t.lights_off_time?p`
                <span class="lc-chip">
                  <span class="lc-dot" style="background:#f59e0b"></span>
                  ${t.lights_on_time}–${t.lights_off_time}
                </span>
              `:m}
          ${t.dark_period_light_leak_guard?p`
                <span class="lc-chip is-guard">
                  🛡️ ${this._lbl("flowering_guard","Flowering dark guard")}
                  <kc-tooltip
                    label=${this._lbl("flowering_guard","Flowering dark guard")}
                    text=${this._lbl("flowering_guard_tooltip","Blocks light leaks, inspection lights, and camera snapshots during the flowering dark period.")}
                  ></kc-tooltip>
                </span>
              `:m}
          ${g?p`
                <span class="lc-chip">
                  ${this._lbl("ramp_label","Sunrise/Sunset ramp")}:
                  ${b}
                  <kc-tooltip
                    label=${this._lbl("ramp_label","Sunrise/Sunset ramp")}
                    text=${[Va(a),this._lbl("ramp_tooltip","Gently ramps grow-light intensity up at lights-on and down before lights-off to reduce light stress.")].filter(Boolean).join(" \u2014 ")}
                  ></kc-tooltip>
                </span>
              `:m}
          ${f?p`
                <span class="lc-chip ${t.in_pre_dark_purge?"is-purge":""}">
                  <span class="lc-dot" style="background:#00acc1"></span>
                  ${this._lbl("purge_label","Pre-Dark Purge")}:
                  ${Math.round(t.pre_dark_purge_minutes??0)} min
                  <kc-tooltip
                    label=${this._lbl("purge_label","Pre-Dark Purge")}
                    text=${this._lbl("purge_tooltip","Boosts exhaust shortly before lights-off to lower absolute humidity ahead of the dark-period temperature drop.")}
                  ></kc-tooltip>
                </span>
              `:m}
          ${t.quiet_hours_enabled?p`
                <span class="lc-chip">
                  <span class="lc-dot" style="background:#9575cd"></span>
                  ${this._lbl("quiet_hours_label","Quiet hours")}:
                  ${t.quiet_hours_start}–${t.quiet_hours_end}
                  <kc-tooltip
                    label=${this._lbl("quiet_hours_label","Quiet hours")}
                    text=${this._lbl("quiet_hours_tooltip","Caps maximum fan speed during the configured quiet window (P0\u2013P1 safety guards still take priority).")}
                  ></kc-tooltip>
                </span>
              `:m}
          ${t.inspection_light_active?p`
                <span class="lc-chip is-warn">
                  🔦 ${this._lbl("inspection_active","Inspection light active")}
                </span>
              `:m}
          ${t.thermal_shutoff_active?p`
                <span class="lc-chip is-danger">
                  🌡️ ${this._lbl("thermal_shutoff","Thermal shutoff (P0)")}
                </span>
              `:t.thermal_dimming_active?p`
                  <span class="lc-chip is-warn">
                    🌡️ ${this._lbl("thermal_dim","Thermal dimming")}
                  </span>
                `:m}
        </div>
      </ha-card>
    `}};J("kraut-control-light-cycle-card",We);it({type:"kraut-control-light-cycle-card",name:"KrautControl 24h Light Cycle",description:"Graphical 24-hour photoperiod bar with live time marker, ramps, pre-dark purge, quiet hours, flowering guard, and DST-safe next switch countdown.",preview:!0});function ui(s,i){if(!s)return null;let t=Date.parse(s);if(!Number.isFinite(t))return null;let e=Math.max(1,Math.ceil((t-i)/6e4));if(e<60)return`${e} min`;let r=Math.floor(e/60),a=e%60;if(r<24)return a>0?`${r} h ${a} min`:`${r} h`;let n=Math.floor(r/24),o=r%24;return o>0?`${n} d ${o} h`:`${n} d`}function hi(s){switch(s){case"grow_light":return"#f59e0b";case"exhaust_fan":case"circulation_fan":case"room_ventilation":return"#06b6d4";case"humidifier":case"dehumidifier":case"irrigation_valve":return"#3b82f6";case"heater":return"#f97316";case"cooler":return"#38bdf8";case"shading_cover":return"#6366f1";case"co2_valve":return"#10b981";default:return"var(--primary-color, #03a9f4)"}}function Ja(s){if(s.is_unavailable)return{primary:s.actual_label,target:null,hint:null,diverging:!1};let i=!!(s.has_command&&s.target_label&&s.target_label!=="\u2014"),t=typeof s.is_converged=="boolean"?s.is_converged:!i||s.actual_label===s.target_label;return i&&!t&&s.actual_label!==s.target_label?{primary:s.actual_label,target:s.target_label,hint:s.target_hint??null,diverging:!0}:{primary:s.actual_label,target:null,hint:s.actual_is_on?s.target_hint??null:null,diverging:!1}}function Qa(s){let i=[],t=new Map;for(let r of s){let a=r.scope||"tent",n=t.get(a);n||(n={label:r.scope_label||a,devs:[]},t.set(a,n),i.push(a)),n.devs.push(r)}let e=i.length>1;return i.map(r=>{let a=t.get(r),n=[],o=new Map;for(let c of a.devs){let u=c.role||c.actuator_id,d=o.get(u);d||(d=[],o.set(u,d),n.push(u)),d.push(c)}let l=n.map(c=>{let u=o.get(c);if(u.length===1)return{kind:"single",device:u[0]};let d=u[0],h=!!d.reason_label&&u.every(b=>b.reason_label===d.reason_label),g=!!d.priority&&u.every(b=>b.priority===d.priority);return{kind:"group",role:c,roleLabel:d.role_label||c,icon:d.icon,devices:u,sharedReason:h?d.reason_label:null,sharedPriority:g?d.priority:null}});return{scope:r,scopeLabel:a.label,showHeading:e,items:l}})}function gi(s){switch(s){case"P0":return"prio-p0";case"P1":return"prio-p1";case"P2":return"prio-p2";case"P3":return"prio-p3";case"P4":return"prio-p4";default:return"prio-none"}}var mi=2500,Xa=3e4;function ts(s){if(s===void 0)return"";let i=Number(s);return Number.isFinite(i)?String(Math.round(i*2)/2):s}function fi(s){s?.unref?.()}var qe=class extends Y{constructor(){super();this._hass=null;this._lastCoreWatchKey="";this._lastPowerWatchKey="";this._lastPowerRefreshMs=0;this._powerDebounceTimer=null;this._fetchSeq=0;this._retryAfterMs=0;this._timerId=null;this._config={},this._data=null,this._loading=!1,this._error=null,this._actionError=null,this._openMenuId=null,this._openMenuMode="pause",this._busyIds=new Set,this._resumingAll=!1,this._nowMs=Date.now()}static{this.styles=[at,yt,Z`
      ha-card {
        padding: 14px 16px;
        color: var(--primary-text-color);
        background: var(--kc-surface-card);
      }

      .ac-wrap {
        container-type: inline-size;
        container-name: ac-card;
      }

      .ac-header {
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 8px;
        flex-wrap: wrap;
        margin-bottom: 10px;
        padding-bottom: 8px;
        border-bottom: 1px solid var(--kc-divider);
      }

      .ac-title {
        font-size: var(--kc-card-title-size, 1rem);
        font-weight: 600;
        display: inline-flex;
        align-items: center;
        gap: 6px;
      }

      .ac-summary-bar {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 6px;
        margin-bottom: 8px;
      }

      .ac-badge {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        padding: 2px 9px;
        border-radius: var(--kc-radius-pill);
        font-size: var(--kc-font-xs);
        font-weight: 600;
        background: var(--kc-surface-subtle);
        color: var(--secondary-text-color);
      }

      .ac-badge.is-amber {
        background: color-mix(
          in srgb,
          var(--warning-color, #ff9800) 16%,
          transparent
        );
        color: var(--primary-text-color);
      }

      .ac-resume-all-btn {
        appearance: none;
        display: inline-flex;
        align-items: center;
        gap: 4px;
        padding: 3px 10px;
        border-radius: var(--kc-radius-pill);
        border: 1px solid
          color-mix(in srgb, var(--warning-color, #ff9800) 58%, transparent);
        background: color-mix(
          in srgb,
          var(--warning-color, #ff9800) 16%,
          transparent
        );
        color: var(--primary-text-color);
        font-family: inherit;
        font-size: var(--kc-font-xs);
        font-weight: 600;
        cursor: pointer;
        transition: background-color 0.15s ease, border-color 0.15s ease;
      }

      .ac-resume-all-btn ha-icon {
        --mdc-icon-size: 14px;
      }

      .ac-resume-all-btn:hover:not(:disabled) {
        background: color-mix(
          in srgb,
          var(--warning-color, #ff9800) 26%,
          transparent
        );
      }

      .ac-resume-all-btn:disabled {
        opacity: 0.55;
        cursor: default;
      }

      .ac-safety-note {
        font-size: var(--kc-font-xs);
        line-height: var(--kc-lh-normal);
        color: var(--secondary-text-color);
        padding: 7px 10px;
        border-radius: var(--kc-radius-s);
        margin-bottom: 8px;
        background: color-mix(
          in srgb,
          var(--warning-color, #ff9800) 10%,
          transparent
        );
        border-left: 3px solid var(--warning-color, #ff9800);
      }

      .ac-scope-heading {
        font-size: var(--kc-font-xs);
        font-weight: 700;
        text-transform: uppercase;
        letter-spacing: 0.05em;
        color: var(--secondary-text-color);
        padding: 10px 6px 4px;
      }

      .ac-scope-section:first-of-type .ac-scope-heading {
        padding-top: 2px;
      }

      /* Desktop table header (hidden on mobile < 680px) */
      .ac-table-head {
        display: none;
      }

      .ac-list {
        display: flex;
        flex-direction: column;
      }

      /* Mobile-first 2-line divider row (no box-in-box borders) */
      .ac-row {
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto;
        grid-template-areas:
          "ident actions"
          "meta meta"
          "menu menu";
        align-items: center;
        column-gap: 8px;
        row-gap: 4px;
        padding: 9px 6px;
        border-top: 1px solid var(--kc-divider);
        background: transparent;
        transition: background-color 0.15s ease;
      }

      .ac-scope-section .ac-list > .ac-row:first-child,
      .ac-scope-section .ac-list > .ac-group:first-child > .ac-group-head {
        border-top: none;
      }

      .ac-row:hover {
        background: var(--kc-hover-bg);
      }

      .ac-row.is-excluded {
        background: color-mix(
          in srgb,
          var(--warning-color, #ff9800) 9%,
          transparent
        );
      }

      .ac-row.is-hold {
        background: color-mix(in srgb, #fb8c00 8%, transparent);
      }

      .ac-row.is-fault {
        background: color-mix(
          in srgb,
          var(--error-color, #e53935) 9%,
          transparent
        );
      }

      /* Grouped same-role header & subrows (W-12) */
      .ac-group-head {
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto;
        grid-template-areas:
          "ident prio"
          "reason reason";
        align-items: center;
        column-gap: 8px;
        row-gap: 2px;
        padding: 9px 6px 5px;
        border-top: 1px solid var(--kc-divider);
        color: var(--primary-text-color);
      }

      .ac-group-ident {
        grid-area: ident;
        display: flex;
        align-items: center;
        gap: 8px;
        min-width: 0;
      }

      .ac-group-title {
        font-size: var(--kc-font-m);
        font-weight: 600;
        line-height: var(--kc-lh-tight);
      }

      .ac-group-count {
        font-size: var(--kc-font-xs);
        font-weight: 600;
        color: var(--secondary-text-color);
        padding: 1px 6px;
        border-radius: var(--kc-radius-pill);
        background: var(--kc-surface-subtle);
      }

      .ac-group-reason {
        grid-area: reason;
        font-size: var(--kc-font-xs);
        color: var(--secondary-text-color);
        padding-left: 28px;
      }

      .ac-group-prio {
        grid-area: prio;
        justify-self: end;
      }

      .ac-row.is-subrow {
        padding-top: 7px;
        padding-bottom: 7px;
        padding-left: 26px;
        border-top: 1px solid
          color-mix(in srgb, var(--kc-divider) 65%, transparent);
        position: relative;
      }

      .ac-row.is-subrow::before {
        content: "";
        position: absolute;
        left: 14px;
        top: 6px;
        bottom: 6px;
        width: 2px;
        border-radius: 2px;
        background: var(--kc-divider);
      }

      .ac-ident {
        grid-area: ident;
        display: flex;
        align-items: center;
        gap: 8px;
        min-width: 0;
        background: none;
        border: none;
        padding: 0;
        margin: 0;
        text-align: left;
        color: inherit;
        cursor: pointer;
        font: inherit;
      }

      .ac-ident:hover .ac-name {
        text-decoration: underline;
      }

      .ac-icon {
        --mdc-icon-size: 20px;
        flex: 0 0 auto;
        color: var(--ac-icon-color, var(--primary-color, #03a9f4));
        transition: color 0.18s ease;
      }

      .ac-icon.is-off {
        color: var(--disabled-text-color, rgba(127, 127, 127, 0.55));
      }

      .ac-icon.is-paused {
        color: var(--warning-color, #ff9800);
      }

      .ac-icon.is-fault {
        color: var(--error-color, #e53935);
      }

      .ac-ident-text {
        min-width: 0;
      }

      .ac-name {
        font-size: var(--kc-font-m);
        font-weight: 600;
        line-height: var(--kc-lh-tight);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      .ac-sub {
        font-size: var(--kc-font-xs);
        color: var(--secondary-text-color);
        line-height: 1.25;
        margin-top: 1px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      /* Mobile meta wrapper (flattens via display:contents on desktop >= 680px) */
      .ac-meta {
        grid-area: meta;
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 6px 10px;
        padding-left: 28px;
        font-size: var(--kc-font-s);
        line-height: 1.35;
      }

      .ac-row.is-subrow .ac-meta {
        padding-left: 0;
      }

      .ac-status-cell {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        font-variant-numeric: tabular-nums;
        font-size: var(--kc-font-s);
        font-weight: 500;
        min-width: 0;
        flex-wrap: wrap;
      }

      .ac-dot {
        width: 8px;
        height: 8px;
        border-radius: 50%;
        flex: 0 0 auto;
        background: rgba(127, 127, 127, 0.42);
      }

      .ac-dot.is-on {
        background: #22c55e;
      }

      .ac-dot.is-pulse {
        box-shadow: 0 0 0 0 rgba(34, 197, 94, 0.55);
        animation: kc-dot-pulse 2.4s ease-out infinite;
      }

      .ac-dot.is-paused {
        background: var(--warning-color, #ff9800);
      }

      .ac-dot.is-fault {
        background: var(--error-color, #e53935);
      }

      @keyframes kc-dot-pulse {
        0% {
          box-shadow: 0 0 0 0 rgba(34, 197, 94, 0.55);
        }
        70% {
          box-shadow: 0 0 0 6px rgba(34, 197, 94, 0);
        }
        100% {
          box-shadow: 0 0 0 0 rgba(34, 197, 94, 0);
        }
      }

      @media (prefers-reduced-motion: reduce) {
        .ac-dot.is-pulse {
          animation: none;
        }
        .ac-row,
        .ac-icon,
        .ac-icon-btn,
        .ac-resume-all-btn {
          transition: none;
        }
      }

      .ac-val-actual {
        color: var(--primary-text-color);
      }

      .ac-arrow {
        color: var(--warning-color, #ff9800);
        font-weight: 700;
      }

      .ac-val-target {
        color: var(--warning-color, #ed6c02);
        font-weight: 600;
      }

      .ac-val-hint {
        font-size: var(--kc-font-xs);
        color: var(--secondary-text-color);
        font-weight: 400;
      }

      .ac-power-cell {
        font-size: var(--kc-font-xs);
        font-variant-numeric: tabular-nums;
        color: var(--secondary-text-color);
        white-space: nowrap;
      }

      .ac-power-cell.is-empty {
        display: none;
      }

      .ac-reason-cell {
        font-size: var(--kc-font-xs);
        color: var(--secondary-text-color);
        min-width: 0;
        overflow-wrap: anywhere;
      }

      .ac-prio-cell {
        display: inline-flex;
        align-items: center;
      }

      .ac-prio {
        display: inline-block;
        padding: 1px 6px;
        border-radius: var(--kc-radius-s);
        font-size: var(--kc-font-xs);
        font-weight: 700;
        letter-spacing: 0.02em;
        line-height: 1.4;
      }

      .prio-p0 {
        background: color-mix(
          in srgb,
          var(--error-color, #e53935) 20%,
          transparent
        );
        color: var(--error-color, #e53935);
      }

      .prio-p1 {
        background: color-mix(in srgb, #f4511e 18%, transparent);
        color: #f4511e;
      }

      .prio-p2 {
        background: color-mix(
          in srgb,
          var(--warning-color, #ff9800) 18%,
          transparent
        );
        color: var(--warning-color, #e65100);
      }

      .prio-p3 {
        background: color-mix(in srgb, #26a69a 18%, transparent);
        color: color-mix(in srgb, #00897b 65%, var(--primary-text-color));
      }

      .prio-p4 {
        background: color-mix(in srgb, #5c6bc0 18%, transparent);
        color: color-mix(in srgb, #5c6bc0 65%, var(--primary-text-color));
      }

      .prio-none {
        background: var(
          --secondary-background-color,
          rgba(127, 127, 127, 0.14)
        );
        color: var(--secondary-text-color);
      }

      /* Actions cell with 36x36 icon-only buttons (W-11 & W-20) */
      .ac-actions {
        grid-area: actions;
        display: inline-flex;
        align-items: center;
        justify-content: flex-end;
        gap: 4px;
      }

      .ac-ctrl-pill {
        display: inline-flex;
        align-items: center;
        gap: 3px;
        padding: 2px 7px;
        border-radius: var(--kc-radius-pill);
        font-size: 0.72rem;
        font-weight: 600;
        white-space: nowrap;
        background: color-mix(
          in srgb,
          var(--warning-color, #ff9800) 18%,
          transparent
        );
        color: var(--primary-text-color);
      }

      .ac-icon-btn {
        appearance: none;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 36px;
        height: 36px;
        padding: 0;
        border-radius: 50%;
        border: 1px solid transparent;
        background: transparent;
        color: var(--secondary-text-color);
        cursor: pointer;
        flex: 0 0 auto;
        transition:
          background-color 0.15s ease,
          color 0.15s ease,
          border-color 0.15s ease;
      }

      .ac-icon-btn ha-icon {
        --mdc-icon-size: 18px;
      }

      .ac-icon-btn:hover:not(:disabled) {
        background: var(--kc-hover-bg);
        color: var(--primary-text-color);
        border-color: var(--kc-divider);
      }

      .ac-icon-btn[aria-expanded="true"] {
        background: color-mix(
          in srgb,
          var(--warning-color, #ff9800) 16%,
          transparent
        );
        color: var(--warning-color, #ed6c02);
        border-color: color-mix(
          in srgb,
          var(--warning-color, #ff9800) 45%,
          transparent
        );
      }

      .ac-icon-btn.is-resume {
        background: color-mix(
          in srgb,
          var(--warning-color, #ff9800) 18%,
          transparent
        );
        color: var(--warning-color, #ed6c02);
        border-color: color-mix(
          in srgb,
          var(--warning-color, #ff9800) 50%,
          transparent
        );
      }

      .ac-icon-btn.is-resume:hover:not(:disabled) {
        background: color-mix(
          in srgb,
          var(--warning-color, #ff9800) 30%,
          transparent
        );
      }

      .ac-icon-btn:disabled {
        opacity: 0.45;
        cursor: default;
      }

      button:focus-visible {
        outline: 2px solid var(--primary-color, #03a9f4);
        outline-offset: 2px;
      }

      .ac-menu {
        grid-area: menu;
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 6px;
        padding-top: 6px;
        margin-top: 2px;
        border-top: 1px dashed var(--kc-divider);
      }

      .ac-menu-btn {
        appearance: none;
        border: 1px solid
          color-mix(in srgb, var(--warning-color, #ff9800) 50%, transparent);
        background: color-mix(
          in srgb,
          var(--warning-color, #ff9800) 12%,
          transparent
        );
        color: var(--primary-text-color);
        border-radius: var(--kc-radius-s);
        padding: 5px 10px;
        font-size: var(--kc-font-xs);
        font-weight: 600;
        cursor: pointer;
        font-family: inherit;
      }

      .ac-menu-btn:hover:not(:disabled) {
        background: color-mix(
          in srgb,
          var(--warning-color, #ff9800) 24%,
          transparent
        );
      }

      .ac-menu-btn.is-cancel {
        border-color: var(--kc-border-strong);
        background: transparent;
        color: var(--secondary-text-color);
      }

      .ac-hint {
        font-size: var(--kc-font-m);
        color: var(--secondary-text-color);
      }

      .ac-error {
        font-size: var(--kc-font-s);
        color: var(--error-color, #d9534f);
        margin-bottom: 6px;
      }

      /* Desktop 6-column table layout via Container Query (W-15) */
      @container ac-card (min-width: 680px) {
        .ac-table-head {
          display: grid;
          grid-template-columns:
            minmax(175px, 1.85fr)
            minmax(135px, 1.35fr)
            minmax(62px, 0.55fr)
            minmax(140px, 1.55fr)
            minmax(46px, 0.4fr)
            minmax(82px, auto);
          align-items: center;
          column-gap: 10px;
          padding: 4px 8px 7px;
          border-bottom: 1px solid var(--kc-divider);
          font-size: var(--kc-font-xs);
          font-weight: 700;
          text-transform: uppercase;
          letter-spacing: 0.04em;
          color: var(--secondary-text-color);
        }

        .ac-th-power {
          text-align: right;
        }

        .ac-th-prio {
          text-align: center;
        }

        .ac-th-action {
          text-align: right;
        }

        .ac-row {
          grid-template-columns:
            minmax(175px, 1.85fr)
            minmax(135px, 1.35fr)
            minmax(62px, 0.55fr)
            minmax(140px, 1.55fr)
            minmax(46px, 0.4fr)
            minmax(82px, auto);
          grid-template-areas:
            "ident status power reason prio actions"
            "menu menu menu menu menu menu";
          column-gap: 10px;
          row-gap: 0;
          padding: 7px 8px;
        }

        .ac-meta {
          display: contents;
        }

        .ac-status-cell {
          grid-area: status;
        }

        .ac-power-cell {
          grid-area: power;
          text-align: right;
          display: block;
        }

        .ac-power-cell.is-empty {
          display: block;
          opacity: 0.45;
        }

        .ac-reason-cell {
          grid-area: reason;
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 5px;
        }

        .ac-prio-cell {
          grid-area: prio;
          justify-content: center;
        }

        .ac-group-head {
          grid-template-columns:
            minmax(175px, 1.85fr)
            minmax(135px, 1.35fr)
            minmax(62px, 0.55fr)
            minmax(140px, 1.55fr)
            minmax(46px, 0.4fr)
            minmax(82px, auto);
          grid-template-areas: "ident . . reason prio .";
          column-gap: 10px;
          padding: 8px 8px 4px;
        }

        .ac-group-reason {
          padding-left: 0;
        }

        .ac-group-prio {
          justify-self: center;
        }

        .ac-row.is-subrow {
          padding-left: 8px;
        }

        .ac-row.is-subrow .ac-ident {
          padding-left: 20px;
        }

        .ac-row.is-subrow::before {
          left: 17px;
        }

        .ac-menu {
          margin-top: 6px;
        }
      }
    `]}static{this.properties={_config:{state:!0},_data:{state:!0},_loading:{state:!0},_error:{state:!0},_actionError:{state:!0},_openMenuId:{state:!0},_openMenuMode:{state:!0},_busyIds:{state:!0},_resumingAll:{state:!0},_nowMs:{state:!0}}}static getStubConfig(){return{type:"custom:kraut-control-actuators-card",show_header:!0}}connectedCallback(){super.connectedCallback(),this._timerId===null&&(this._timerId=setInterval(()=>{this._nowMs=Date.now(),this._hass&&!this._loading&&Date.now()>=this._retryAfterMs&&(typeof document>"u"||!document.hidden)&&this._maybeRefresh(!0)},Xa),fi(this._timerId))}disconnectedCallback(){super.disconnectedCallback(),this._timerId!==null&&(clearInterval(this._timerId),this._timerId=null),this._powerDebounceTimer!==null&&(clearTimeout(this._powerDebounceTimer),this._powerDebounceTimer=null)}setConfig(t){this._config=t||{},this._lastCoreWatchKey="",this._lastPowerWatchKey="",this._retryAfterMs=0,this._hass&&this._maybeRefresh()}set hass(t){this._hass=t,t&&this._maybeRefresh()}get hass(){return this._hass}getCardSize(){let t=this._data?.devices?.length??3;return Math.max(3,Math.min(8,1+Math.ceil(t*.7)))}getGridOptions(){return{columns:12,rows:"auto"}}_resolvedLang(){return this._config.language||this._hass?.locale?.language||this._hass?.language||"en"}_computeCoreWatchKey(){let t=this._resolvedLang(),e=this._config.growbox||"",r=this._config.entity||"",a=this._config.scope||"all",n=this._hass?.states,o=this._data?.status_entity_id||r,l=this._data?.lung_room_status_entity_id||"",c=[t,e,r,a];if(o&&n&&n[o]){let u=n[o];c.push(u?.state??"",String(u?.last_updated??""),String(u?.attributes?.reason_key??""),String(u?.attributes?.excluded_actuators_count??""),String(u?.attributes?.manual_override_active??""))}if(l&&n&&n[l]){let u=n[l];c.push(u?.state??"",String(u?.last_updated??""))}if(this._data?.devices&&n)for(let u of this._data.devices){let d=n[u.actuator_id];if(d&&c.push(`${u.actuator_id}=${d.state}:${String(d.attributes?.percentage??d.attributes?.brightness??"")}:${String(d.attributes?.hvac_action??"")}:${String(d.attributes?.temperature??"")}`),u.extract_entity_id){let h=n[u.extract_entity_id];h&&c.push(`${u.extract_entity_id}=${h.state}:${String(h.attributes?.percentage??"")}`)}}return c.join("|")}_computePowerWatchKey(){let t=this._hass?.states;if(!this._data?.devices||!t)return"";let e=[],r=new Set;for(let a of this._data.devices){let n=a.power_sensor_entity_id;if(!n||r.has(n))continue;r.add(n);let o=t[n];o&&e.push(`${n}=${ts(o.state)}`)}return e.join("|")}async _maybeRefresh(t=!1){if(!this._hass||typeof this._hass.callWS!="function")return;let e=this._computeCoreWatchKey(),r=this._computePowerWatchKey(),a=e!==this._lastCoreWatchKey,n=r!==this._lastPowerWatchKey;if(!t&&!a&&!n&&(this._data!==null||this._loading||Date.now()<this._retryAfterMs))return;if(!t&&!a&&n&&this._data!==null){let l=Date.now(),c=l-this._lastPowerRefreshMs;if(c<mi){this._powerDebounceTimer===null&&(this._powerDebounceTimer=setTimeout(()=>{this._powerDebounceTimer=null,this._lastPowerRefreshMs=Date.now(),this._maybeRefresh(!0)},mi-c),fi(this._powerDebounceTimer));return}this._lastPowerRefreshMs=l}this._powerDebounceTimer!==null&&(clearTimeout(this._powerDebounceTimer),this._powerDebounceTimer=null),this._lastCoreWatchKey=e,this._lastPowerWatchKey=r;let o=++this._fetchSeq;this._loading=!0,this._error=null;try{let l={type:"kraut_control/actuator_overview",language:this._resolvedLang()};this._config.growbox&&(l.growbox=this._config.growbox),this._config.entity&&(l.entity_id=this._config.entity),this._config.scope&&(l.scope=this._config.scope);let c=await this._hass.callWS(l);if(o!==this._fetchSeq)return;this._data=c,this._nowMs=Date.now(),this._retryAfterMs=0,this._lastCoreWatchKey=this._computeCoreWatchKey(),this._lastPowerWatchKey=this._computePowerWatchKey()}catch(l){if(o!==this._fetchSeq)return;this._error=W(l),this._retryAfterMs=Date.now()+15e3}finally{o===this._fetchSeq&&(this._loading=!1)}}_lbl(t,e){return this._data?.labels?.[t]??e}_openMoreInfo(t){this.dispatchEvent(new CustomEvent("hass-more-info",{bubbles:!0,composed:!0,detail:{entityId:t}}))}async _callExclusionService(t,e){this._hass&&(typeof this._hass.callService=="function"?await this._hass.callService("kraut_control","set_actuator_exclusion",e,{entity_id:t}):await this._hass.callWS({type:"call_service",domain:"kraut_control",service:"set_actuator_exclusion",service_data:e,target:{entity_id:t}}))}async _setExclusion(t,e,r,a=!1){let n=this._data?.status_entity_id||this._config.entity;if(!this._hass||!n||this._busyIds.has(t))return;let o=new Set(this._busyIds);o.add(t),this._busyIds=o,this._actionError=null,this._openMenuId=null;let l={actuator_entity_id:t,excluded:e};e&&typeof r=="number"&&(l.duration_minutes=r,a&&(l.extend=!0));try{await this._callExclusionService(n,l),e&&a&&rt(this._lbl("extended_toast","Pause extended."),{host:this,kind:"success"}),await this._maybeRefresh(!0)}catch(c){this._actionError=W(c)}finally{let c=new Set(this._busyIds);c.delete(t),this._busyIds=c}}async _resumeAllInScope(){let t=this._data?.status_entity_id||this._config.entity,e=this._data?.devices??[];if(!this._hass||!t||this._resumingAll)return;let r=e.filter(o=>o.excluded||o.control_state==="manual_hold").map(o=>o.actuator_id);if(r.length===0)return;this._resumingAll=!0,this._actionError=null,this._openMenuId=null;let a=new Set(this._busyIds);for(let o of r)a.add(o);this._busyIds=a;let n=0;try{for(let o of r)await this._callExclusionService(t,{actuator_entity_id:o,excluded:!1}),n+=1;n>0&&rt(this._lbl("resumed_all_toast","Resumed {count} paused device(s).").replace("{count}",String(n)),{host:this,kind:"success"}),await this._maybeRefresh(!0)}catch(o){this._actionError=W(o),n>0&&await this._maybeRefresh(!0)}finally{let o=new Set(this._busyIds);for(let l of r)o.delete(l);this._busyIds=o,this._resumingAll=!1}}_toggleMenu(t,e){if(this._openMenuId===t&&this._openMenuMode===e){this._openMenuId=null;return}this._openMenuId=t,this._openMenuMode=e}_renderDurationMenu(t,e){let r=this._openMenuMode==="extend";return p`
      <div class="ac-menu" data-menu-mode="${this._openMenuMode}">
        <button
          type="button"
          class="ac-menu-btn"
          ?disabled=${e}
          @click=${()=>this._setExclusion(t.actuator_id,!0,30,r)}
        >
          ${r?this._lbl("opt_plus_30m","+30 min"):this._lbl("opt_30m","30 min")}
        </button>
        <button
          type="button"
          class="ac-menu-btn"
          ?disabled=${e}
          @click=${()=>this._setExclusion(t.actuator_id,!0,120,r)}
        >
          ${r?this._lbl("opt_plus_2h","+2 h"):this._lbl("opt_2h","2 h")}
        </button>
        <button
          type="button"
          class="ac-menu-btn"
          ?disabled=${e}
          @click=${()=>this._setExclusion(t.actuator_id,!0,1440,r)}
        >
          ${r?this._lbl("opt_plus_24h","+24 h"):this._lbl("opt_24h","24 h")}
        </button>
        <button
          type="button"
          class="ac-menu-btn"
          ?disabled=${e}
          @click=${()=>this._setExclusion(t.actuator_id,!0,void 0,!1)}
        >
          ${this._lbl("opt_indefinite","Until resumed")}
        </button>
        <button
          type="button"
          class="ac-menu-btn is-cancel"
          @click=${()=>{this._openMenuId=null}}
        >
          ${this._lbl("cancel_btn","Cancel")}
        </button>
      </div>
    `}_renderDeviceRow(t,e){let r=!!e?.isSubrow,a=t.excluded,n=t.control_state==="manual_hold",o=t.control_state==="unavailable"||t.control_state==="mode_conflict",l=a||n,c=["ac-row"];r&&c.push("is-subrow"),a?c.push("is-excluded"):n?c.push("is-hold"):o&&c.push("is-fault");let u=this._busyIds.has(t.actuator_id)||this._resumingAll,d=this._openMenuId===t.actuator_id,h=d&&this._openMenuMode==="pause",g=d&&this._openMenuMode==="extend",b=["ac-icon"];o?b.push("is-fault"):l?b.push("is-paused"):t.actual_is_on||b.push("is-off");let f=["ac-dot"];o?f.push("is-fault"):l?f.push("is-paused"):t.actual_is_on&&(f.push("is-on"),t.control_state==="active"&&f.push("is-pulse"));let y=m;if(a){let F=ui(t.excluded_until,this._nowMs),T=F?this._lbl("paused_remaining","Paused \xB7 {duration}").replace("{duration}",F):this._lbl("paused_indefinite","Paused \xB7 Manual");y=p`<span class="ac-ctrl-pill">⏸ ${T}</span>`}else if(n){let F=ui(t.manual_hold_until,this._nowMs),T=F?this._lbl("hold_remaining","Hold \xB7 {duration}").replace("{duration}",F):t.control_state_label;y=p`<span class="ac-ctrl-pill">✋ ${T}</span>`}let L=Ja(t),S=typeof t.power_w=="number",R=!e?.hideSharedReason||l||o,$=!!(t.priority&&(!e?.hideSharedPrio||o)),C=this._lbl("pause_btn","Pause"),j=this._lbl("resume_btn","Resume"),A=this._lbl("extend_btn","Extend pause");return p`
      <div
        class="${c.join(" ")}"
        data-actuator-id="${t.actuator_id}"
        style="--ac-icon-color: ${hi(t.role)};"
      >
        <button
          type="button"
          class="ac-ident"
          @click=${()=>this._openMoreInfo(t.actuator_id)}
          title="${t.actuator_id}"
        >
          ${r?m:p`<ha-icon
                class="${b.join(" ")}"
                icon="${t.icon}"
              ></ha-icon>`}
          <div class="ac-ident-text">
            <div class="ac-name">${t.name}</div>
            ${r?m:p`<div class="ac-sub">${t.role_label}</div>`}
          </div>
        </button>

        <div class="ac-meta">
          <div class="ac-status-cell">
            <span class="${f.join(" ")}" aria-hidden="true"></span>
            <span class="ac-val-actual">${L.primary}</span>
            ${L.diverging&&L.target?p`
                  <span class="ac-arrow" aria-hidden="true">→</span>
                  <span class="ac-val-target">${L.target}</span>
                `:m}
            ${L.hint?p`<span class="ac-val-hint">${L.hint}</span>`:m}
          </div>

          <div class="ac-power-cell ${S?"":"is-empty"}">
            ${S?`${t.power_w} W`:"\u2014"}
          </div>

          <div class="ac-reason-cell">
            ${y}
            ${R?p`<span>${t.reason_label}</span>`:m}
          </div>

          <div class="ac-prio-cell">
            ${$?p`
                  <span class="ac-prio ${gi(t.priority)}">
                    ${t.priority}
                  </span>
                `:m}
          </div>
        </div>

        <div class="ac-actions">
          ${l?p`
                <button
                  type="button"
                  class="ac-icon-btn ac-extend-btn"
                  ?disabled=${u}
                  aria-label="${A}"
                  title="${A}"
                  aria-expanded=${g?"true":"false"}
                  @click=${()=>this._toggleMenu(t.actuator_id,"extend")}
                >
                  <ha-icon icon="mdi:plus"></ha-icon>
                </button>
                <button
                  type="button"
                  class="ac-icon-btn is-resume ac-resume-btn"
                  ?disabled=${u}
                  aria-label="${j}"
                  title="${j}"
                  @click=${()=>this._setExclusion(t.actuator_id,!1)}
                >
                  <ha-icon icon="mdi:play"></ha-icon>
                </button>
              `:p`
                <button
                  type="button"
                  class="ac-icon-btn ac-pause-btn"
                  ?disabled=${u}
                  aria-label="${C}"
                  title="${C}"
                  aria-expanded=${h?"true":"false"}
                  @click=${()=>this._toggleMenu(t.actuator_id,"pause")}
                >
                  <ha-icon icon="mdi:pause"></ha-icon>
                </button>
              `}
        </div>

        ${d?this._renderDurationMenu(t,u):m}
      </div>
    `}_renderRoleGroup(t){let e=t.devices.some(o=>o.actual_is_on),r=t.devices.some(o=>o.control_state==="unavailable"||o.control_state==="mode_conflict"),a=t.devices.every(o=>o.excluded||o.control_state==="manual_hold"),n=["ac-icon"];return r?n.push("is-fault"):a?n.push("is-paused"):e||n.push("is-off"),p`
      <div class="ac-group" data-role-group="${t.role}">
        <div
          class="ac-group-head"
          style="--ac-icon-color: ${hi(t.role)};"
        >
          <div class="ac-group-ident">
            <ha-icon
              class="${n.join(" ")}"
              icon="${t.icon}"
            ></ha-icon>
            <span class="ac-group-title">${t.roleLabel}</span>
            <span class="ac-group-count">${t.devices.length}</span>
          </div>
          ${t.sharedReason?p`<div class="ac-group-reason">${t.sharedReason}</div>`:m}
          ${t.sharedPriority?p`
                <div class="ac-group-prio">
                  <span class="ac-prio ${gi(t.sharedPriority)}">
                    ${t.sharedPriority}
                  </span>
                </div>
              `:m}
        </div>
        ${t.devices.map(o=>this._renderDeviceRow(o,{isSubrow:!0,hideSharedReason:!!t.sharedReason,hideSharedPrio:!!t.sharedPriority}))}
      </div>
    `}render(){if(this._error)return p`
        <ha-card>
          <div class="ac-error">${this._error}</div>
        </ha-card>
      `;if(!this._data)return p`
        <ha-card>
          <div class="ac-hint">
            ${this._loading?"Loading regulated devices\u2026":"Waiting for KrautControl\u2026"}
          </div>
        </ha-card>
      `;if(!this._data.found)return p`
        <ha-card>
          <div class="ac-hint">
            ${this._data.empty_message||"No active KrautControl growbox found."}
          </div>
        </ha-card>
      `;let t=this._data,e=this._config.show_header!==!1,r=Array.isArray(t.devices)?t.devices:[],a=t.excluded_count??0,n=t.manual_hold_count??0,o=a+n,l=Qa(r);return p`
      <ha-card>
        <div class="ac-wrap">
          ${e?p`
                <div class="ac-header">
                  <div class="ac-title">
                    ⚙️ ${this._lbl("heading","Regulated Devices")}
                  </div>
                  ${t.growbox?p`<span class="ac-badge">${t.growbox}</span>`:m}
                </div>
              `:m}

          ${o>0?p`
                <div class="ac-summary-bar">
                  ${a>0?p`
                        <span class="ac-badge is-amber">
                          ⏸
                          ${this._lbl("summary_excluded","{count} paused").replace("{count}",String(a))}
                        </span>
                      `:m}
                  ${n>0?p`
                        <span class="ac-badge is-amber">
                          ✋
                          ${this._lbl("summary_holds","{count} manual hold").replace("{count}",String(n))}
                        </span>
                      `:m}
                  <button
                    type="button"
                    class="ac-resume-all-btn"
                    ?disabled=${this._resumingAll}
                    @click=${()=>this._resumeAllInScope()}
                  >
                    <ha-icon icon="mdi:play"></ha-icon>
                    ${this._lbl("resume_all_btn","Resume all")}
                  </button>
                </div>
              `:m}

          ${a>0?p`
                <div class="ac-safety-note">
                  🛡️
                  ${this._lbl("p0_safety_note","P0 emergency cutoffs (water leak, \u2265 43 \xB0C over-temp) remain active even while paused.")}
                </div>
              `:m}

          ${this._actionError?p`<div class="ac-error" role="alert">
                ${this._actionError}
              </div>`:m}

          ${r.length===0?p`
                <div class="ac-hint">
                  ${this._lbl("empty","No actuators configured for this growbox yet.")}
                </div>
              `:p`
                <div class="ac-table-head" role="row">
                  <div>${this._lbl("col_device","Device & Role")}</div>
                  <div>
                    ${this._lbl("col_status","Actual / Target")}
                    <kc-tooltip
                      .text=${this._lbl("col_status_tip","Current measured state \u2192 Autopilot target (arrow shown only when adjusting).")}
                      .label=${this._lbl("col_status","Actual / Target")}
                      position="bottom"
                    ></kc-tooltip>
                  </div>
                  <div class="ac-th-power">
                    ${this._lbl("col_power","Power")}
                  </div>
                  <div>${this._lbl("col_reason","Reason")}</div>
                  <div class="ac-th-prio">
                    ${this._lbl("col_priority","Prio")}
                  </div>
                  <div class="ac-th-action">
                    ${this._lbl("col_action","Action")}
                  </div>
                </div>

                ${l.map(c=>p`
                    <div
                      class="ac-scope-section"
                      data-scope="${c.scope}"
                    >
                      ${c.showHeading?p`<div class="ac-scope-heading">
                            ${c.scopeLabel}
                          </div>`:m}
                      <div class="ac-list">
                        ${c.items.map(u=>u.kind==="group"?this._renderRoleGroup(u):this._renderDeviceRow(u.device))}
                      </div>
                    </div>
                  `)}
              `}
        </div>
      </ha-card>
    `}};J("kraut-control-actuators-card",qe);it({type:"kraut-control-actuators-card",name:"KrautControl Regulated Devices",description:"Live overview of all regulated growbox, irrigation, and Lung-Room actuators with capability-honest actual/target state, reason, P0\u2013P4 priority, role grouping, and 1-click pause/extend controls.",preview:!0});var es={seedling:"#84cc16",early_veg:"#22c55e",late_veg:"#10b981",stretch:"#0ea5e9",early_flower:"#f59e0b",late_flower:"#ec4899",drying:"#8b5cf6",curing:"#6366f1"};function rs(s){return s&&es[s]||"#64748b"}function Ot(s){if(!s)return"";let i=Date.parse(s);if(!Number.isFinite(i)){let n=/^(\d{4}-\d{2}-\d{2})/.exec(s.trim());return n?n[1]:""}let t=new Date(i),e=t.getFullYear(),r=String(t.getMonth()+1).padStart(2,"0"),a=String(t.getDate()).padStart(2,"0");return`${e}-${r}-${a}`}function de(s,i){let t=/^(\d{4})-(\d{2})-(\d{2})$/.exec(s);if(!t)return s;let e=new Date(Number(t[1]),Number(t[2])-1,Number(t[3]),12,0,0);try{return new Intl.DateTimeFormat(i||"en",{month:"short",day:"2-digit"}).format(e)}catch{return`${t[3]}.${t[2]}.`}}function _i(s,i,t){let e=new Date(s,i,1,12,0,0);try{return new Intl.DateTimeFormat(t||"en",{month:"long",year:"numeric"}).format(e)}catch{return`${s}-${String(i+1).padStart(2,"0")}`}}function Ze(s){if(!s)return"";let i=Date.parse(s);if(!Number.isFinite(i))return"";let t=new Date(i),e=t.getFullYear(),r=String(t.getMonth()+1).padStart(2,"0"),a=String(t.getDate()).padStart(2,"0"),n=String(t.getHours()).padStart(2,"0"),o=String(t.getMinutes()).padStart(2,"0");return`${e}-${r}-${a}T${n}:${o}`}function Ye(s){let i=String(s||"").trim();if(!i)return null;let t=Date.parse(i);return Number.isFinite(t)?new Date(t).toISOString():null}var xt=864e5;function Ve(s){if(!s.length)return null;let i=s[0],t=s[0],e=0;for(let r of s)r<i&&(i=r),r>t&&(t=r),e+=r;return{min:i,avg:e/s.length,max:t}}function bi(s,i,t,e,r=Date.now()){let a=i?[...i]:[],n=t?[...t]:[],o=e?[...e]:[],l=s.started_at?Date.parse(s.started_at):Number.NaN,c=s.finished_at?Date.parse(s.finished_at):Number.NaN,u=Number.isFinite(l)?l:Number.NaN,d=Number.isFinite(c)?c:s.status==="active"?r:Number.NaN,h=[];for(let _ of a){let M=Date.parse(_.started_at);if(Number.isFinite(M)&&h.push(M),_.ended_at){let v=Date.parse(_.ended_at);Number.isFinite(v)&&h.push(v)}}for(let _ of o){let M=Date.parse(_.timestamp_utc);Number.isFinite(M)&&h.push(M)}for(let _ of n){let M=Date.parse(_.captured_at);Number.isFinite(M)&&h.push(M)}if(Number.isFinite(u)||(u=h.length?Math.min(...h):r-xt),Number.isFinite(d)||(d=h.length?Math.max(...h,u+xt):r),h.length){let _=Math.max(...h);_>d&&(d=_);let M=Math.min(...h);M<u&&(u=M)}let g=Math.max(xt,d-u),b=Math.max(1,s.total_days||Math.ceil(g/xt)),f=a.length?[...a].sort((_,M)=>Date.parse(_.started_at)-Date.parse(M.started_at)):s.active_phase?[{phase:s.active_phase,phase_label:s.active_phase_label||s.active_phase,started_at:new Date(u).toISOString(),ended_at:s.finished_at,duration_days:b}]:[],y=f.map((_,M)=>{let v=Date.parse(_.started_at),E=f[M+1],O=_.ended_at?Date.parse(_.ended_at):E?Date.parse(E.started_at):d,N=Number.isFinite(v)&&Number.isFinite(O)?Math.max(xt*.5,O-v):Math.max(1,_.duration_days??1)*xt,k=typeof _.duration_days=="number"&&_.duration_days>0?_.duration_days:Math.max(1,Math.round(N/xt));return{ph:_,weight:N,durDays:k}}),L=y.reduce((_,M)=>_+M.weight,0)||1,S=y.length<=8?6:3,R=y.map(_=>Math.max(S,_.weight/L*100)),$=R.reduce((_,M)=>_+M,0)||100,C=[],j=0;for(let _=0;_<y.length;_+=1){let M=R[_]/$*100,v=y[_];C.push({phase:v.ph.phase,phaseLabel:v.ph.phase_label||v.ph.phase,color:rs(v.ph.phase),startedAt:v.ph.started_at,endedAt:v.ph.ended_at,durationDays:v.durDays,startPct:j,widthPct:M}),j+=M}let A=new Map,F=(_,M,v,E,O)=>{let N=A.get(_),k=typeof v=="number"&&v>0?v:Math.max(1,Math.floor((M-u)/xt)+1);return N?(M<N.firstTsMs&&(N.firstTsMs=M),E&&!N.phase&&(N.phase=E,N.phaseLabel=O)):(N={dateKey:_,runDay:k,phase:E,phaseLabel:O,firstTsMs:M,photoCount:0,noteCount:0,hasMilestone:!1,hasPhaseChange:!1,snapshots:[],temps:[],rhs:[],vpds:[],seenClimateKeys:new Set},A.set(_,N)),N},T=(_,M,v,E,O)=>{_.seenClimateKeys.has(M)||(_.seenClimateKeys.add(M),typeof v=="number"&&Number.isFinite(v)&&_.temps.push(v),typeof E=="number"&&Number.isFinite(E)&&_.rhs.push(E),typeof O=="number"&&Number.isFinite(O)&&_.vpds.push(O))};for(let _ of n){let M=Ot(_.captured_at);if(!M)continue;let v=Date.parse(_.captured_at),E=F(M,Number.isFinite(v)?v:u,_.run_day,_.phase,_.phase_label);E.photoCount+=1,E.snapshots.push(_),T(E,`snap:${_.file_path}`,_.canopy_temp_c,_.canopy_rh_pct,_.leaf_vpd_kpa)}for(let _ of o){let M=Ot(_.timestamp_utc);if(!M)continue;let v=Date.parse(_.timestamp_utc),E=F(M,Number.isFinite(v)?v:u,_.run_day,_.phase,_.phase_label);if(_.kind==="journal")E.noteCount+=1,_.category==="milestone"&&(E.hasMilestone=!0),T(E,`journal:${_.id}`,_.canopy_temp_c,_.canopy_rh_pct,_.leaf_vpd_kpa);else if(_.kind==="phase")E.hasPhaseChange=!0;else if(_.kind==="snapshot"){let O=_.file_path?`snap:${_.file_path}`:`tl:${_.id}`;T(E,O,_.canopy_temp_c,_.canopy_rh_pct,_.leaf_vpd_kpa)}}let U=[],V=new Map,H=[...A.values()].sort((_,M)=>_.dateKey.localeCompare(M.dateKey));for(let _ of H){let M=(_.firstTsMs-u)/g*100,v=Math.max(2,Math.min(98,M)),E=Ve(_.temps),O=Ve(_.rhs),N=Ve(_.vpds),k=Math.max(_.temps.length,_.rhs.length,_.vpds.length),D=k>0?{sampleCount:k,tempMin:E?E.min:null,tempAvg:E?E.avg:null,tempMax:E?E.max:null,rhMin:O?O.min:null,rhAvg:O?O.avg:null,rhMax:O?O.max:null,vpdMin:N?N.min:null,vpdAvg:N?N.avg:null,vpdMax:N?N.max:null}:null,K={dateKey:_.dateKey,runDay:_.runDay,phase:_.phase,phaseLabel:_.phaseLabel,positionPct:v,photoCount:_.photoCount,noteCount:_.noteCount,hasMilestone:_.hasMilestone,hasPhaseChange:_.hasPhaseChange,snapshots:_.snapshots,climateSummary:D};U.push(K),V.set(_.dateKey,K)}return{startMs:u,endMs:d,startDateKey:Ot(new Date(u).toISOString()),endDateKey:Ot(new Date(d).toISOString()),totalDays:b,segments:C,days:U,daysByDate:V}}function vi(s,i,t,e,r){let a=new Date(s,i,1),n=new Date(s,i+1,0).getDate(),o=(a.getDay()+6)%7,l=[];for(let d=0;d<o;d+=1)l.push({dateKey:null,dayNum:null,inRunRange:!1,bucket:null});let c=String(i+1).padStart(2,"0");for(let d=1;d<=n;d+=1){let h=String(d).padStart(2,"0"),g=`${s}-${c}-${h}`,b=(!e||g>=e)&&(!r||g<=r);l.push({dateKey:g,dayNum:d,inRunRange:b,bucket:t.get(g)??null})}let u=(7-l.length%7)%7;for(let d=0;d<u;d+=1)l.push({dateKey:null,dayNum:null,inRunRange:!1,bucket:null});return l}var is=4,as=64,yi=300,ss=2e4,Je={note:"#607d8b",watering_feeding:"#039be5",training:"#8e24aa",defoliation:"#43a047",transplant:"#8d6e63",ipm:"#fb8c00",milestone:"#fbc02d"};function pe(s,i){if(!s)return"";let t=Date.parse(s);if(!Number.isFinite(t))return s.slice(0,16).replace("T"," ");try{return new Intl.DateTimeFormat(i||"en",{month:"short",day:"2-digit",hour:"2-digit",minute:"2-digit"}).format(new Date(t))}catch{return s.slice(0,16).replace("T"," ")}}function ue(s){let i=[];return typeof s.canopy_temp_c=="number"&&Number.isFinite(s.canopy_temp_c)&&i.push(`${s.canopy_temp_c.toFixed(1)} \xB0C`),typeof s.canopy_rh_pct=="number"&&Number.isFinite(s.canopy_rh_pct)&&i.push(`${Math.round(s.canopy_rh_pct)}% RH`),typeof s.leaf_vpd_kpa=="number"&&Number.isFinite(s.leaf_vpd_kpa)&&i.push(`${s.leaf_vpd_kpa.toFixed(2)} kPa`),i.join(" \xB7 ")}function Qe(s,i,t,e,r){if(i===null)return null;let a=n=>e===0?String(Math.round(n)):n.toFixed(e);return s!==null&&t!==null&&a(s)!==a(t)?`${a(s)}\u2013${a(t)}${r} (\xD8 ${a(i)}${r})`:`${a(i)}${r}`}var Xe=class extends Y{constructor(){super();this._hass=null;this._loading=!1;this._fetchSeq=0;this._lastSignature="";this._retryAfterMs=0;this._objectUrls=new Map;this._mediaExpiry=new Map;this._retriedPaths=new Set;this._fetchQueue=[];this._queuedPaths=new Set;this._inFlightPaths=new Set;this._mediaGeneration=0;this._visiblePaths=new Set;this._intersectionObserver=null;this._observedElementPaths=new WeakMap;this._lightboxTrigger=null;this._onKeyDownBound=t=>{t.key==="Escape"&&this._lightbox?(t.preventDefault(),this._closeLightbox()):t.key==="ArrowLeft"&&this._lightbox?.snapshotIndex!=null?(t.preventDefault(),this._stepLightbox(-1)):t.key==="ArrowRight"&&this._lightbox?.snapshotIndex!=null&&(t.preventDefault(),this._stepLightbox(1))};let t=new Date;this._config={},this._payload=null,this._selectedRunId=null,this._composerOpen=!1,this._category="note",this._noteText="",this._noteTimestamp="",this._photoMode="none",this._filter="all",this._newestFirst=!0,this._selectedDateKey=null,this._selectedPhaseFilter=null,this._calendarOpen=!1,this._calendarYear=t.getFullYear(),this._calendarMonth0=t.getMonth(),this._exportScope="run",this._editRunOpen=!1,this._runDraft=null,this._savingRun=!1,this._editingEntry=null,this._confirmDeleteEntryId=null,this._confirmDeleteSnapshotPath=null,this._confirmLightboxDelete=!1,this._capturingSnapshot=!1,this._submitting=!1,this._downloading=!1,this._feedbackText="",this._feedbackKind="",this._error=null,this._mediaUrls={},this._lightbox=null}static{this.styles=[at,Dt,yt,dt,Z`
      ha-card {
        container-type: inline-size;
        padding: 14px 16px;
        color: var(--primary-text-color);
        background: var(--kc-surface-card);
      }
      ha-icon {
        --mdc-icon-size: 16px;
        flex-shrink: 0;
      }
      .jr-header {
        display: flex;
        justify-content: space-between;
        align-items: center;
        flex-wrap: wrap;
        gap: 8px;
        margin-bottom: 10px;
        padding-bottom: 8px;
        border-bottom: 1px solid var(--kc-divider);
      }
      .jr-title {
        font-size: var(--kc-card-title-size, 1rem);
        font-weight: 600;
        display: inline-flex;
        align-items: center;
        gap: 6px;
      }
      .jr-toolbar {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        margin-bottom: 10px;
      }
      .jr-run-controls {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 6px;
        flex: 1 1 280px;
        min-width: 0;
      }
      .jr-select {
        flex: 1 1 200px;
        min-width: 0;
        font-weight: 600;
      }
      .jr-actions-right {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 6px;
      }
      .jr-dl-group {
        display: inline-flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 4px;
      }
      .jr-chip-btn {
        border: 1px solid var(--kc-border-strong);
        background: var(--kc-surface-subtle);
        color: var(--primary-text-color);
        border-radius: var(--kc-radius-pill);
        padding: 5px 11px;
        min-height: 34px;
        font-family: inherit;
        font-size: var(--kc-font-xs);
        font-weight: 600;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        gap: 5px;
        transition: border-color 0.14s ease, color 0.14s ease, background-color 0.14s ease;
      }
      .jr-chip-btn:hover:not(:disabled) {
        border-color: var(--primary-color, #03a9f4);
        color: var(--primary-color, #03a9f4);
      }
      .jr-chip-btn.is-active {
        background: color-mix(in srgb, var(--primary-color, #03a9f4) 18%, transparent);
        border-color: var(--primary-color, #03a9f4);
        color: var(--primary-color, #03a9f4);
      }
      .jr-chip-btn.is-primary {
        background: var(--primary-color, #03a9f4);
        border-color: var(--primary-color, #03a9f4);
        color: var(--text-primary-color, #fff);
      }
      .jr-chip-btn.is-primary:hover:not(:disabled) {
        color: var(--text-primary-color, #fff);
        filter: brightness(1.06);
      }
      .jr-chip-btn.is-danger {
        color: var(--error-color, #d9534f);
        border-color: color-mix(in srgb, var(--error-color, #d9534f) 45%, transparent);
        background: color-mix(in srgb, var(--error-color, #d9534f) 10%, transparent);
      }
      .jr-chip-btn.is-danger:hover:not(:disabled) {
        background: var(--error-color, #d9534f);
        color: #fff;
      }
      .jr-chip-btn:disabled {
        opacity: 0.5;
        cursor: not-allowed;
      }
      .jr-icon-btn {
        border: 1px solid transparent;
        background: transparent;
        color: var(--secondary-text-color);
        border-radius: 50%;
        width: 32px;
        height: 32px;
        padding: 0;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        transition: background-color 0.14s ease, color 0.14s ease;
      }
      .jr-icon-btn:hover:not(:disabled) {
        background: var(--kc-hover-bg);
        color: var(--primary-text-color);
      }
      .jr-icon-btn.is-danger:hover:not(:disabled) {
        color: var(--error-color, #d9534f);
        background: color-mix(in srgb, var(--error-color, #d9534f) 12%, transparent);
      }
      .jr-icon-btn:disabled {
        opacity: 0.45;
        cursor: not-allowed;
      }
      .jr-kpis {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
        margin-bottom: 8px;
      }
      .jr-kpi {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        padding: 3px 9px;
        border-radius: var(--kc-radius-pill);
        font-size: var(--kc-font-xs);
        font-weight: 600;
        background: var(--kc-surface-subtle);
        color: var(--secondary-text-color);
        border: 1px solid var(--kc-divider);
        font-variant-numeric: tabular-nums;
      }
      .jr-kpi ha-icon {
        --mdc-icon-size: 14px;
      }
      .jr-kpi.is-active-run {
        color: var(--success-color, #2e7d32);
        border-color: color-mix(in srgb, var(--success-color, #2e7d32) 45%, transparent);
        background: color-mix(in srgb, var(--success-color, #2e7d32) 10%, transparent);
      }
      .jr-kpi.is-genetics {
        color: var(--primary-text-color);
        border-color: color-mix(in srgb, #10b981 38%, transparent);
        background: color-mix(in srgb, #10b981 11%, transparent);
      }
      .jr-kpi.is-genetics.is-auto {
        border-color: color-mix(in srgb, #8b5cf6 42%, transparent);
        background: color-mix(in srgb, #8b5cf6 12%, transparent);
      }
      .jr-kpi.is-efficiency {
        color: var(--success-color, #2e7d32);
        border-color: color-mix(in srgb, #22c55e 45%, transparent);
        background: color-mix(in srgb, #22c55e 12%, transparent);
      }
      .jr-meta-line {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 6px 12px;
        font-size: var(--kc-font-xs);
        color: var(--secondary-text-color);
        margin-bottom: 10px;
        padding: 6px 10px;
        border-radius: var(--kc-radius-s);
        background: var(--kc-surface-subtle);
      }
      .jr-meta-item {
        display: inline-flex;
        align-items: center;
        gap: 4px;
      }
      .jr-meta-item strong {
        color: var(--primary-text-color);
        font-weight: 600;
      }
      .jr-panel {
        padding: 12px;
        border-radius: var(--kc-radius-m);
        border: 1px solid var(--kc-divider);
        background: var(--kc-surface-subtle);
        margin-bottom: 12px;
        display: flex;
        flex-direction: column;
        gap: 10px;
      }
      .jr-panel-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        font-size: var(--kc-font-s);
        font-weight: 600;
        color: var(--primary-text-color);
      }
      .jr-form-grid {
        display: grid;
        grid-template-columns: 1fr;
        gap: 8px 12px;
      }
      .jr-field {
        display: flex;
        flex-direction: column;
        gap: 4px;
      }
      .jr-field label {
        font-size: var(--kc-font-xs);
        font-weight: 600;
        color: var(--secondary-text-color);
      }
      .jr-input {
        width: 100%;
        box-sizing: border-box;
        min-height: 38px;
        padding: 6px 10px;
        border-radius: var(--kc-radius-s);
        border: 1px solid var(--kc-border-strong);
        background: var(--kc-surface-card);
        color: var(--primary-text-color);
        font-family: inherit;
        font-size: var(--kc-font-s);
      }
      .jr-field-hint {
        font-size: var(--kc-font-xs);
        color: var(--secondary-text-color);
      }
      .jr-cat-pills {
        display: flex;
        flex-wrap: wrap;
        gap: 5px;
      }
      .jr-cat-pill {
        border: 1px solid var(--kc-border-strong);
        background: var(--kc-surface-card);
        color: var(--secondary-text-color);
        border-radius: var(--kc-radius-pill);
        padding: 4px 10px;
        min-height: 30px;
        font-family: inherit;
        font-size: var(--kc-font-xs);
        font-weight: 600;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        gap: 5px;
      }
      .jr-cat-pill.is-selected {
        color: var(--primary-text-color);
        border-color: var(--cat-color, var(--primary-color, #03a9f4));
        background: color-mix(
          in srgb,
          var(--cat-color, var(--primary-color, #03a9f4)) 16%,
          transparent
        );
      }
      .jr-dot {
        width: 7px;
        height: 7px;
        border-radius: 50%;
        background: var(--cat-color, var(--primary-color, #03a9f4));
        display: inline-block;
        flex-shrink: 0;
      }
      .jr-textarea {
        width: 100%;
        box-sizing: border-box;
        min-height: 62px;
        max-height: 180px;
        resize: vertical;
        padding: 8px 10px;
        border-radius: var(--kc-radius-s);
        border: 1px solid var(--kc-border-strong);
        background: var(--kc-surface-card);
        color: var(--primary-text-color);
        font-family: inherit;
        font-size: var(--kc-font-s);
        line-height: 1.45;
      }
      .jr-composer-foot {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
      }
      .jr-photo-opts {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 6px;
      }
      .jr-form-btns {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        margin-left: auto;
      }
      .jr-guard-note {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        font-size: var(--kc-font-xs);
        color: var(--secondary-text-color);
        padding: 4px 9px;
        border-radius: var(--kc-radius-s);
        background: color-mix(in srgb, var(--warning-color, #ff9800) 12%, transparent);
        border: 1px solid color-mix(in srgb, var(--warning-color, #ff9800) 40%, transparent);
      }
      .jr-submit-btn {
        border: none;
        background: var(--primary-color, #03a9f4);
        color: var(--text-primary-color, #fff);
        border-radius: var(--kc-radius-pill);
        padding: 7px 15px;
        min-height: 36px;
        font-family: inherit;
        font-size: var(--kc-font-xs);
        font-weight: 600;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        gap: 5px;
      }
      .jr-submit-btn:disabled {
        opacity: 0.5;
        cursor: not-allowed;
      }
      .jr-feedback {
        font-size: var(--kc-font-xs);
        padding: 6px 10px;
        border-radius: var(--kc-radius-s);
        background: var(--kc-surface-subtle);
        color: var(--secondary-text-color);
        margin-bottom: 10px;
      }
      .jr-feedback.is-ok {
        color: var(--success-color, #2e7d32);
      }
      .jr-feedback.is-warn {
        color: var(--warning-color, #e65100);
      }
      .jr-feedback.is-error {
        color: var(--error-color, #d9534f);
      }

      /* Two-level interactive Grow Timeline (W-27 / W-30) */
      .jr-macro-wrap {
        margin-bottom: 12px;
        padding: 10px 12px;
        border-radius: var(--kc-radius-m);
        border: 1px solid var(--kc-divider);
        background: var(--kc-surface-subtle);
      }
      .jr-macro-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        flex-wrap: wrap;
        gap: 6px;
        margin-bottom: 8px;
        font-size: var(--kc-font-xs);
        font-weight: 600;
        color: var(--secondary-text-color);
      }
      .jr-macro-head-left {
        display: inline-flex;
        align-items: center;
        gap: 6px;
      }
      .jr-macro-bar-wrap {
        position: relative;
        padding-bottom: 16px;
      }
      .jr-macro-bar {
        display: flex;
        width: 100%;
        height: 28px;
        border-radius: 8px;
        overflow: hidden;
        background: var(--kc-divider);
        gap: 2px;
      }
      .jr-macro-seg {
        border: none;
        padding: 0 6px;
        height: 100%;
        color: #fff;
        font-family: inherit;
        font-size: 0.75rem;
        font-weight: 700;
        cursor: pointer;
        display: flex;
        align-items: center;
        justify-content: center;
        overflow: hidden;
        white-space: nowrap;
        text-overflow: ellipsis;
        text-shadow: 0 1px 2px rgba(0, 0, 0, 0.35);
        transition: filter 0.14s ease, opacity 0.14s ease;
      }
      .jr-macro-seg:hover {
        filter: brightness(1.08);
      }
      .jr-macro-seg.is-dimmed {
        opacity: 0.38;
      }
      .jr-macro-seg.is-selected {
        box-shadow: inset 0 0 0 2px #fff;
      }
      .jr-macro-markers {
        position: absolute;
        left: 0;
        right: 0;
        bottom: 0;
        height: 14px;
      }
      .jr-marker-btn {
        position: absolute;
        top: 1px;
        transform: translateX(-50%);
        width: 12px;
        height: 12px;
        padding: 0;
        border-radius: 50%;
        border: 2px solid var(--kc-surface-card);
        background: var(--primary-color, #03a9f4);
        cursor: pointer;
        transition: transform 0.12s ease;
      }
      .jr-marker-btn:hover,
      .jr-marker-btn.is-selected {
        transform: translateX(-50%) scale(1.3);
        z-index: 2;
      }
      .jr-marker-btn.is-photo {
        background: #14b8a6;
      }
      .jr-marker-btn.is-milestone {
        background: #f59e0b;
        width: 14px;
        height: 14px;
        top: 0;
      }
      .jr-macro-legend {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
        margin-top: 6px;
      }
      .jr-phase-pill {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        border: 1px solid var(--kc-divider);
        background: var(--kc-surface-card);
        color: var(--secondary-text-color);
        border-radius: var(--kc-radius-pill);
        padding: 2px 8px;
        font-family: inherit;
        font-size: var(--kc-font-xs);
        font-weight: 600;
        cursor: pointer;
      }
      .jr-phase-pill.is-selected {
        color: var(--primary-text-color);
        border-color: var(--primary-color, #03a9f4);
      }
      .jr-day-strip {
        display: flex;
        gap: 6px;
        overflow-x: auto;
        padding: 8px 0 2px;
        scrollbar-width: thin;
      }
      .jr-day-chip {
        flex: 0 0 auto;
        border: 1px solid var(--kc-divider);
        background: var(--kc-surface-card);
        color: var(--primary-text-color);
        border-radius: var(--kc-radius-s);
        padding: 4px 9px;
        font-family: inherit;
        font-size: var(--kc-font-xs);
        font-weight: 600;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        gap: 6px;
        font-variant-numeric: tabular-nums;
      }
      .jr-day-chip:hover {
        border-color: var(--primary-color, #03a9f4);
      }
      .jr-day-chip.is-selected {
        background: color-mix(in srgb, var(--primary-color, #03a9f4) 16%, transparent);
        border-color: var(--primary-color, #03a9f4);
        color: var(--primary-color, #03a9f4);
      }
      .jr-day-dots {
        display: inline-flex;
        align-items: center;
        gap: 3px;
      }
      .jr-mini-dot {
        width: 6px;
        height: 6px;
        border-radius: 50%;
        display: inline-block;
      }
      .jr-mini-dot.is-photo {
        background: #14b8a6;
      }
      .jr-mini-dot.is-note {
        background: #03a9f4;
      }
      .jr-mini-dot.is-milestone {
        background: #f59e0b;
      }

      /* Collapsible Monthly Calendar (W-30) */
      .jr-cal-wrap {
        margin-top: 10px;
        padding-top: 10px;
        border-top: 1px solid var(--kc-divider);
      }
      .jr-cal-nav {
        display: flex;
        align-items: center;
        justify-content: space-between;
        margin-bottom: 6px;
        font-size: var(--kc-font-s);
        font-weight: 600;
      }
      .jr-cal-grid {
        display: grid;
        grid-template-columns: repeat(7, 1fr);
        gap: 4px;
      }
      .jr-cal-wd {
        text-align: center;
        font-size: var(--kc-font-xs);
        font-weight: 600;
        color: var(--secondary-text-color);
        padding: 2px 0;
      }
      .jr-cal-cell {
        min-height: 36px;
        border-radius: var(--kc-radius-s);
        border: 1px solid transparent;
        background: transparent;
        color: var(--secondary-text-color);
        font-family: inherit;
        font-size: var(--kc-font-xs);
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 2px;
        padding: 3px 2px;
        cursor: default;
        font-variant-numeric: tabular-nums;
      }
      .jr-cal-cell.is-in-run {
        background: var(--kc-surface-card);
        color: var(--primary-text-color);
        border-color: var(--kc-divider);
      }
      .jr-cal-cell.has-activity {
        cursor: pointer;
        font-weight: 700;
      }
      .jr-cal-cell.has-activity:hover {
        border-color: var(--primary-color, #03a9f4);
      }
      .jr-cal-cell.is-selected {
        border-color: var(--primary-color, #03a9f4);
        background: color-mix(in srgb, var(--primary-color, #03a9f4) 18%, transparent);
        color: var(--primary-color, #03a9f4);
      }

      /* Daily Summary Card (W-30) */
      .jr-day-summary {
        margin-bottom: 12px;
        padding: 10px 12px;
        border-radius: var(--kc-radius-m);
        border: 1px solid color-mix(in srgb, var(--primary-color, #03a9f4) 40%, transparent);
        background: color-mix(in srgb, var(--primary-color, #03a9f4) 6%, var(--kc-surface-card));
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      .jr-day-summary-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        flex-wrap: wrap;
        gap: 6px;
      }
      .jr-day-summary-title {
        font-size: var(--kc-font-s);
        font-weight: 600;
        display: inline-flex;
        align-items: center;
        gap: 6px;
      }
      .jr-day-climate-grid {
        display: flex;
        flex-wrap: wrap;
        gap: 8px 16px;
        font-size: var(--kc-font-xs);
        color: var(--secondary-text-color);
        font-variant-numeric: tabular-nums;
      }
      .jr-day-climate-grid strong {
        color: var(--primary-text-color);
      }

      /* Gallery & Snapshot strip */
      .jr-gallery-wrap {
        margin-bottom: 12px;
      }
      .jr-subhead {
        display: flex;
        align-items: center;
        justify-content: space-between;
        flex-wrap: wrap;
        gap: 6px;
        margin-bottom: 8px;
        font-size: var(--kc-font-s);
        font-weight: 600;
        color: var(--secondary-text-color);
      }
      .jr-subhead-title {
        display: inline-flex;
        align-items: center;
        gap: 6px;
      }
      .jr-subhead-actions {
        display: inline-flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 6px;
      }
      .jr-strip {
        display: flex;
        gap: 8px;
        overflow-x: auto;
        padding-bottom: 4px;
        scrollbar-width: thin;
      }
      .jr-thumb-card {
        flex: 0 0 118px;
        border-radius: 9px;
        overflow: hidden;
        border: 1px solid var(--kc-divider);
        background: var(--kc-surface-subtle);
        cursor: pointer;
        padding: 0;
        text-align: left;
        color: var(--primary-text-color);
      }
      .jr-thumb-card:hover {
        border-color: var(--primary-color, #03a9f4);
      }
      .jr-thumb-img {
        width: 100%;
        height: 80px;
        object-fit: cover;
        display: block;
        background: rgba(127, 127, 127, 0.15);
      }
      .jr-thumb-placeholder {
        width: 100%;
        height: 80px;
        display: flex;
        align-items: center;
        justify-content: center;
        font-size: var(--kc-font-xs);
        color: var(--secondary-text-color);
        background: rgba(127, 127, 127, 0.12);
      }
      .jr-thumb-meta {
        padding: 4px 6px;
        font-size: 0.74rem;
        line-height: 1.25;
        color: var(--secondary-text-color);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .jr-run-notes {
        padding: 8px 10px;
        border-radius: var(--kc-radius-s);
        border-left: 3px solid var(--primary-color, #03a9f4);
        background: var(--kc-surface-subtle);
        font-size: var(--kc-font-s);
        margin-bottom: 10px;
        white-space: pre-wrap;
      }
      .jr-filters {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        margin-bottom: 8px;
      }
      .jr-filter-pills {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 5px;
      }
      .jr-timeline {
        display: flex;
        flex-direction: column;
        gap: 0;
        position: relative;
      }
      .jr-item {
        display: flex;
        gap: 10px;
        padding: 10px 8px 10px 11px;
        border-top: 1px solid var(--kc-divider);
        background: transparent;
        transition: background-color 0.15s ease;
      }
      .jr-item:first-child {
        border-top: none;
      }
      .jr-item:hover {
        background: var(--kc-hover-bg);
      }
      .jr-item.is-phase {
        border-left: 3px solid var(--success-color, #43a047);
      }
      .jr-item.is-journal {
        border-left: 3px solid var(--cat-color, var(--primary-color, #03a9f4));
      }
      .jr-item.is-snapshot {
        border-left: 3px solid #26a69a;
      }
      .jr-item-body {
        flex: 1 1 auto;
        min-width: 0;
        display: flex;
        flex-direction: column;
        gap: 4px;
      }
      .jr-item-top {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        font-size: var(--kc-font-xs);
        color: var(--secondary-text-color);
      }
      .jr-item-right {
        display: inline-flex;
        align-items: center;
        gap: 4px;
      }
      .jr-badge {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        padding: 2px 8px;
        border-radius: var(--kc-radius-pill);
        font-size: var(--kc-font-xs);
        font-weight: 600;
        background: var(--kc-surface-subtle);
        border: 1px solid var(--kc-divider);
        color: var(--primary-text-color);
      }
      .jr-badge ha-icon {
        --mdc-icon-size: 14px;
      }
      .jr-item-text {
        font-size: var(--kc-font-m);
        line-height: var(--kc-lh-normal);
        color: var(--primary-text-color);
        white-space: pre-wrap;
        word-break: break-word;
      }
      .jr-climate-line {
        font-size: var(--kc-font-xs);
        color: var(--secondary-text-color);
        font-variant-numeric: tabular-nums;
      }
      .jr-confirm-bar {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        margin-top: 4px;
        padding: 6px 10px;
        border-radius: var(--kc-radius-s);
        background: color-mix(in srgb, var(--error-color, #d9534f) 10%, transparent);
        border: 1px solid color-mix(in srgb, var(--error-color, #d9534f) 38%, transparent);
        font-size: var(--kc-font-xs);
        color: var(--primary-text-color);
      }
      .jr-confirm-actions {
        display: inline-flex;
        align-items: center;
        gap: 6px;
      }
      .jr-inline-photo {
        flex: 0 0 76px;
        width: 76px;
        height: 56px;
        border-radius: 7px;
        overflow: hidden;
        border: 1px solid var(--kc-border-strong);
        padding: 0;
        cursor: pointer;
        background: rgba(127, 127, 127, 0.14);
        align-self: center;
      }
      .jr-inline-photo img {
        width: 100%;
        height: 100%;
        object-fit: cover;
        display: block;
      }
      .jr-empty {
        padding: 16px 10px;
        text-align: center;
        font-size: var(--kc-font-s);
        color: var(--secondary-text-color);
      }
      .jr-lightbox-backdrop {
        position: fixed;
        inset: 0;
        z-index: 9999;
        background: rgba(0, 0, 0, 0.82);
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 16px;
      }
      .jr-lightbox-dialog {
        max-width: min(920px, 96vw);
        max-height: 92vh;
        background: var(--ha-card-background, #1e1e1e);
        color: var(--primary-text-color, #fff);
        border-radius: 12px;
        overflow: hidden;
        display: flex;
        flex-direction: column;
        box-shadow: 0 12px 36px rgba(0, 0, 0, 0.55);
      }
      .jr-lightbox-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        flex-wrap: wrap;
        gap: 10px;
        padding: 10px 14px;
        border-bottom: 1px solid var(--divider-color, rgba(255, 255, 255, 0.15));
      }
      .jr-lightbox-head-actions {
        display: inline-flex;
        align-items: center;
        gap: 6px;
      }
      .jr-lightbox-title {
        font-size: 0.92rem;
        font-weight: 600;
      }
      .jr-lightbox-sub {
        font-size: 0.78rem;
        color: var(--secondary-text-color);
      }
      .jr-lightbox-stage {
        background: #000;
        display: flex;
        align-items: center;
        justify-content: center;
        max-height: 70vh;
        overflow: hidden;
      }
      .jr-lightbox-stage img {
        max-width: 100%;
        max-height: 70vh;
        object-fit: contain;
        display: block;
      }
      .jr-lightbox-nav {
        display: flex;
        justify-content: space-between;
        align-items: center;
        padding: 8px 14px;
        gap: 8px;
      }
      .jr-lightbox-confirm {
        padding: 8px 14px;
        border-top: 1px solid var(--divider-color, rgba(255, 255, 255, 0.15));
      }
      @container (min-width: 680px) {
        .jr-form-grid {
          grid-template-columns: repeat(2, minmax(0, 1fr));
        }
        .jr-thumb-card {
          flex: 0 0 140px;
        }
        .jr-thumb-img,
        .jr-thumb-placeholder {
          height: 92px;
        }
        .jr-inline-photo {
          flex: 0 0 92px;
          width: 92px;
          height: 66px;
        }
      }
      button:focus-visible,
      select:focus-visible,
      input:focus-visible,
      textarea:focus-visible {
        outline: var(--kc-focus-ring);
        outline-offset: 2px;
      }
    `]}static{this.properties={_config:{state:!0},_payload:{state:!0},_selectedRunId:{state:!0},_composerOpen:{state:!0},_category:{state:!0},_noteText:{state:!0},_noteTimestamp:{state:!0},_photoMode:{state:!0},_filter:{state:!0},_newestFirst:{state:!0},_selectedDateKey:{state:!0},_selectedPhaseFilter:{state:!0},_calendarOpen:{state:!0},_calendarYear:{state:!0},_calendarMonth0:{state:!0},_exportScope:{state:!0},_editRunOpen:{state:!0},_runDraft:{state:!0},_savingRun:{state:!0},_editingEntry:{state:!0},_confirmDeleteEntryId:{state:!0},_confirmDeleteSnapshotPath:{state:!0},_confirmLightboxDelete:{state:!0},_capturingSnapshot:{state:!0},_submitting:{state:!0},_downloading:{state:!0},_feedbackText:{state:!0},_feedbackKind:{state:!0},_error:{state:!0},_mediaUrls:{state:!0},_lightbox:{state:!0}}}static getStubConfig(){return{type:"custom:kraut-control-journal-card"}}connectedCallback(){super.connectedCallback(),typeof window<"u"&&window.addEventListener("keydown",this._onKeyDownBound),this._payload?.found&&this.updateComplete.then(()=>{this.isConnected&&this._observeOrHydrateMedia()})}updated(){this.isConnected&&this._payload?.found&&this._observeOrHydrateMedia()}disconnectedCallback(){super.disconnectedCallback(),typeof window<"u"&&window.removeEventListener("keydown",this._onKeyDownBound),this._teardownMediaLoader()}_teardownMediaLoader(){this._mediaGeneration+=1,this._fetchQueue.length=0,this._queuedPaths.clear(),this._inFlightPaths.clear(),this._retriedPaths.clear(),this._visiblePaths.clear(),this._intersectionObserver&&(this._intersectionObserver.disconnect(),this._intersectionObserver=null),this._observedElementPaths=new WeakMap,this._revokeObjectUrls()}_revokeObjectUrls(){if(this._objectUrls.size===0)return;let t={...this._mediaUrls};for(let[e,r]of this._objectUrls.entries())typeof URL<"u"&&typeof URL.revokeObjectURL=="function"&&URL.revokeObjectURL(r),t[e]===r&&delete t[e],this._mediaExpiry.delete(e);this._objectUrls.clear(),this._mediaUrls=t}setConfig(t){this._config=t||{},this._lastSignature="",this._retryAfterMs=0,this._hass&&this._loadJournal(void 0,!0)}set hass(t){if(this._hass=t,!t)return;let e=this._stateSignature(t);(e!==this._lastSignature||!this._payload&&!this._loading&&Date.now()>=this._retryAfterMs)&&(this._lastSignature=e,this._loadJournal())}get hass(){return this._hass}getCardSize(){return 6}getGridOptions(){return{columns:"full",rows:"auto",min_columns:6}}_resolvedLang(){return this._config.language||this._hass?.locale?.language||this._hass?.language||"en"}_stateSignature(t){let e=this._resolvedLang(),r=this._payload?.status_entity_id||this._config.entity||"",a=this._payload?.phase_entity_id||"",n=r&&t.states?.[r]?.state||"",o=a&&t.states?.[a]?.state||"";return`${e}|${this._selectedRunId||""}|${n}|${o}`}_syncCalendarAnchor(t){let e=t.finished_at||t.started_at,r=e?Date.parse(e):Date.now(),a=Number.isFinite(r)?new Date(r):new Date;this._calendarYear=a.getFullYear(),this._calendarMonth0=a.getMonth()}async _loadJournal(t,e=!1){if(!this._hass||typeof this._hass.callWS!="function"||!e&&this._loading&&t===void 0)return;let r=++this._fetchSeq;this._loading=!0;try{let a={type:"kraut_control/journal",language:this._resolvedLang()};this._config.growbox&&(a.growbox=this._config.growbox),this._config.entity&&(a.entity_id=this._config.entity);let n=t!==void 0?t:this._selectedRunId;n&&(a.run_id=n);let o=await this._hass.callWS(a);if(r!==this._fetchSeq)return;let l=this._payload?.selected_run?.run_id||null,c=o.selected_run?.run_id||null;l&&c&&l!==c&&(this._teardownMediaLoader(),this._selectedDateKey=null,this._selectedPhaseFilter=null,this._editRunOpen=!1,this._editingEntry=null,this._confirmDeleteEntryId=null,this._confirmDeleteSnapshotPath=null),this._payload=o,this._error=null,this._retryAfterMs=0,o.found&&o.selected_run&&(this._selectedRunId=o.selected_run.run_id,(!l||l!==c)&&this._syncCalendarAnchor(o.selected_run),!o.can_capture_snapshot_now&&this._photoMode==="capture"&&(this._photoMode="none"),!o.has_latest_snapshot&&this._photoMode==="latest"&&(this._photoMode="none"),typeof IntersectionObserver!="function"&&this._hydrateMediaUrls(o)),this._hass&&(this._lastSignature=this._stateSignature(this._hass))}catch(a){if(r!==this._fetchSeq)return;this._error=W(a),this._retryAfterMs=Date.now()+15e3}finally{r===this._fetchSeq&&(this._loading=!1)}}_isMediaFresh(t){if(!this._mediaUrls[t])return!1;let e=this._mediaExpiry.get(t);return e===void 0||Date.now()<e-ss}_touchObjectUrl(t){let e=this._objectUrls.get(t);e!==void 0&&(this._objectUrls.delete(t),this._objectUrls.set(t,e))}_storeObjectUrl(t,e){let r=this._objectUrls.get(t);r&&(typeof URL<"u"&&typeof URL.revokeObjectURL=="function"&&URL.revokeObjectURL(r),this._objectUrls.delete(t)),this._objectUrls.set(t,e);let a={...this._mediaUrls,[t]:e},n=this._lightbox?.path??null;for(;this._objectUrls.size>as;){let o=null;for(let c of this._objectUrls.keys())if(c!==t&&c!==n&&!this._visiblePaths.has(c)){o=c;break}if(o===null){for(let c of this._objectUrls.keys())if(c!==t&&c!==n){o=c;break}}if(o===null)break;let l=this._objectUrls.get(o);this._objectUrls.delete(o),l&&typeof URL<"u"&&typeof URL.revokeObjectURL=="function"&&URL.revokeObjectURL(l),a[o]===l&&delete a[o],this._mediaExpiry.delete(o)}this._mediaExpiry.delete(t),this._retriedPaths.delete(t),this._mediaUrls=a}_ensureIntersectionObserver(){return typeof IntersectionObserver!="function"?null:(this._intersectionObserver||(this._intersectionObserver=new IntersectionObserver(t=>{for(let e of t){let r=e.target.getAttribute("data-media-path");r&&(e.isIntersecting?(this._visiblePaths.add(r),this._enqueueMediaFetch(r)):this._visiblePaths.delete(r))}},{root:null,rootMargin:"200px 0px"})),this._intersectionObserver)}_observeOrHydrateMedia(){if(!this.isConnected||!this._payload?.found)return;let t=this._ensureIntersectionObserver();if(!t){this._hydrateMediaUrls(this._payload);return}let e=this.shadowRoot?.querySelectorAll("[data-media-path]");if(e)for(let r of e){let a=r.getAttribute("data-media-path");if(!a)continue;let n=this._observedElementPaths.get(r);n!==a&&(n!==void 0&&t.unobserve(r),this._observedElementPaths.set(r,a),t.observe(r))}}_hydrateMediaUrls(t){let e=new Set;for(let r of t.snapshots||[])r.image_url&&e.add(r.image_url);for(let r of t.timeline||[])r.image_url&&e.add(r.image_url);for(let r of e)this._enqueueMediaFetch(r)}_enqueueMediaFetch(t,e){if(!this._hass||!this.isConnected||!t)return;let r=!!e?.priority;if(!!!e?.forceRefresh&&this._isMediaFresh(t)){this._touchObjectUrl(t);return}if(!this._inFlightPaths.has(t)){if(this._queuedPaths.has(t)){if(r){let n=this._fetchQueue.indexOf(t);n>0&&(this._fetchQueue.splice(n,1),this._fetchQueue.unshift(t))}return}this._queuedPaths.add(t),r?this._fetchQueue.unshift(t):this._fetchQueue.push(t),this._drainFetchQueue()}}_drainFetchQueue(){if(!(!this._hass||!this.isConnected))for(;this._inFlightPaths.size<is&&this._fetchQueue.length>0;){let t=this._fetchQueue.shift();if(this._queuedPaths.delete(t),this._inFlightPaths.has(t))continue;this._inFlightPaths.add(t);let e=this._mediaGeneration;this._fetchMediaPath(t,e).finally(()=>{this._inFlightPaths.delete(t),e===this._mediaGeneration&&this.isConnected&&this._drainFetchQueue()})}}async _fetchMediaPath(t,e){if(!this._hass||e!==this._mediaGeneration||!this.isConnected)return null;try{if(typeof this._hass.fetchWithAuth=="function"){let r=await this._hass.fetchWithAuth(t);if(!r.ok||e!==this._mediaGeneration||!this.isConnected||typeof URL>"u"||typeof URL.createObjectURL!="function")return null;let a=await r.blob();if(e!==this._mediaGeneration||!this.isConnected)return null;let n=URL.createObjectURL(a);return e!==this._mediaGeneration||!this.isConnected?(typeof URL.revokeObjectURL=="function"&&URL.revokeObjectURL(n),null):(this._storeObjectUrl(t,n),n)}if(typeof this._hass.callWS=="function"){let r=await this._hass.callWS({type:"auth/sign_path",path:t,expires:yi});if(e===this._mediaGeneration&&this.isConnected&&r&&typeof r.path=="string"&&r.path)return this._mediaExpiry.set(t,Date.now()+yi*1e3),this._retriedPaths.delete(t),this._mediaUrls={...this._mediaUrls,[t]:r.path},r.path}return null}catch{return null}}_onImageError(t){!t||this._retriedPaths.has(t)||(this._retriedPaths.add(t),this._enqueueMediaFetch(t,{priority:!0,forceRefresh:!0}))}_onRunSwitch(t){let r=t.target?.value||null;this._selectedRunId=r,this._feedbackText="",this._feedbackKind="",this._composerOpen=!1,this._editRunOpen=!1,this._selectedDateKey=null,this._selectedPhaseFilter=null,this._editingEntry=null,this._confirmDeleteEntryId=null,this._confirmDeleteSnapshotPath=null,this._teardownMediaLoader(),this._loadJournal(r,!0)}_toggleComposer(t){this._composerOpen=!this._composerOpen,this._composerOpen&&(this._editRunOpen=!1,this._noteTimestamp=t.status==="completed"?Ze(t.finished_at||t.started_at):"",t.status==="completed"&&(this._photoMode="none"))}_toggleEditRun(t){this._editRunOpen=!this._editRunOpen,this._editRunOpen&&(this._composerOpen=!1,this._runDraft={runName:t.run_name||"",cultivar:t.cultivar||"",breeder:t.breeder||"",geneticsType:t.genetics_type||"photoperiod",plantCount:t.plant_count!=null?String(t.plant_count):"",substrateNote:t.substrate_note||"",dryYieldGrams:t.dry_yield_grams!=null?String(t.dry_yield_grams):""})}async _onSaveRunMetadata(t){t.preventDefault();let e=this._payload,r=e?.selected_run,a=this._runDraft,n=e?.status_entity_id||this._config.entity,o=e?.labels||{};if(!(!this._hass||!n||!r||!a||this._savingRun)){this._savingRun=!0,this._feedbackText="",this._feedbackKind="";try{let l=a.plantCount.trim(),c=a.dryYieldGrams.trim(),u={run_id:r.run_id,run_name:a.runName.trim(),cultivar:a.cultivar.trim(),breeder:a.breeder.trim(),genetics_type:a.geneticsType||"photoperiod",substrate_note:a.substrateNote.trim(),plant_count:l===""?0:Math.max(0,Math.round(Number(l))),dry_yield_grams:c===""?0:Math.max(0,Number(c))};await this._hass.callWS({type:"call_service",domain:"kraut_control",service:"update_run_metadata",target:{entity_id:n},service_data:u,return_response:!0}),this._editRunOpen=!1,rt(o.run_updated||"Run metadata saved.",{host:this,kind:"success"}),await this._loadJournal(r.run_id,!0)}catch(l){let c=W(l);this._feedbackText=`${o.save_error||"Could not save:"} ${c}`,this._feedbackKind="is-error"}finally{this._savingRun=!1}}}async _onSubmitEntry(t){t.preventDefault();let e=this._payload,r=e?.selected_run,a=e?.status_entity_id||this._config.entity,n=this._noteText.trim(),o=e?.labels||{};if(!(!this._hass||!a||!r||!n||this._submitting)){this._submitting=!0,this._feedbackText="",this._feedbackKind="";try{let l=Ye(this._noteTimestamp),c=r.status==="completed"||!!l,u={text:n,category:this._category,attach_snapshot:!c&&this._photoMode==="capture",use_latest_snapshot:!c&&this._photoMode==="latest"};l&&(u.timestamp=l),r.status==="completed"&&(u.run_id=r.run_id);let d=await this._hass.callWS({type:"call_service",domain:"kraut_control",service:"add_journal_entry",target:{entity_id:a},service_data:u,return_response:!0}),g=(d?.response??d??{}).entry??{},b=String(g.snapshot_status||"");if(this._noteText="",this._noteTimestamp="",this._photoMode="none",this._composerOpen=!1,b==="dark_period_flowering_guard"){let f=o.saved_photo_blocked_flower||"Entry saved \u2014 live photo blocked during flowering dark period.";this._feedbackText=f,this._feedbackKind="is-warn",rt(f,{host:this,kind:"warning",durationMs:5500})}else if(b==="dark_period_guard"){let f=o.saved_photo_blocked_dark||"Entry saved \u2014 live photo skipped during lights-off.";this._feedbackText=f,this._feedbackKind="is-warn",rt(f,{host:this,kind:"warning",durationMs:5500})}else b==="captured"?rt(o.saved_with_photo||"Entry & photo saved.",{host:this,kind:"success"}):b==="skipped_backdated"||l?rt(o.saved_backdated||"Backdated journal entry saved.",{host:this,kind:"success"}):rt(o.saved_ok||"Entry saved.",{host:this,kind:"success"});await this._loadJournal(r.run_id,!0)}catch(l){let c=W(l);this._feedbackText=`${o.save_error||"Could not save entry:"} ${c}`,this._feedbackKind="is-error"}finally{this._submitting=!1}}}_startEditEntry(t){t.entry_id&&(this._confirmDeleteEntryId=null,this._editingEntry={entryId:t.entry_id,category:t.category||"note",text:t.text||"",timestampLocal:Ze(t.timestamp_utc)})}async _onSaveEntryEdit(t){t.preventDefault();let e=this._payload,r=e?.selected_run,a=this._editingEntry,n=e?.status_entity_id||this._config.entity,o=e?.labels||{};if(!this._hass||!n||!r||!a||this._submitting)return;let l=a.text.trim();if(l){this._submitting=!0,this._feedbackText="",this._feedbackKind="";try{let c={entry_id:a.entryId,run_id:r.run_id,text:l,category:a.category},u=Ye(a.timestampLocal);u&&(c.timestamp=u),await this._hass.callWS({type:"call_service",domain:"kraut_control",service:"update_journal_entry",target:{entity_id:n},service_data:c,return_response:!0}),this._editingEntry=null,rt(o.entry_updated||"Journal entry updated.",{host:this,kind:"success"}),await this._loadJournal(r.run_id,!0)}catch(c){let u=W(c);this._feedbackText=`${o.save_error||"Could not save entry:"} ${u}`,this._feedbackKind="is-error"}finally{this._submitting=!1}}}async _onDeleteEntry(t){let e=this._payload,r=e?.selected_run,a=e?.status_entity_id||this._config.entity,n=e?.labels||{};if(!(!this._hass||!a||!r||this._submitting)){this._submitting=!0,this._feedbackText="",this._feedbackKind="";try{await this._hass.callWS({type:"call_service",domain:"kraut_control",service:"delete_journal_entry",target:{entity_id:a},service_data:{entry_id:t,run_id:r.run_id},return_response:!0}),this._confirmDeleteEntryId=null,this._editingEntry?.entryId===t&&(this._editingEntry=null),rt(n.entry_deleted||"Journal entry deleted.",{host:this,kind:"success"}),await this._loadJournal(r.run_id,!0)}catch(o){let l=W(o);this._feedbackText=`${n.delete_error||"Delete failed:"} ${l}`,this._feedbackKind="is-error"}finally{this._submitting=!1}}}async _onCaptureSnapshotNow(){let t=this._payload,e=t?.selected_run,r=t?.status_entity_id||this._config.entity,a=t?.labels||{};if(!(!this._hass||!r||!e||!t?.can_capture_snapshot_now||this._capturingSnapshot)){this._capturingSnapshot=!0,this._feedbackText="",this._feedbackKind="";try{await this._hass.callWS({type:"call_service",domain:"kraut_control",service:"capture_snapshot",target:{entity_id:r},service_data:{allow_dark:!1},return_response:!0}),rt(a.snapshot_captured||"Snapshot captured.",{host:this,kind:"success"}),await this._loadJournal(e.run_id,!0)}catch(n){let o=W(n);this._feedbackText=`${a.snapshot_capture_error||"Snapshot failed:"} ${o}`,this._feedbackKind="is-error"}finally{this._capturingSnapshot=!1}}}async _onDeleteSnapshot(t){let e=this._payload,r=e?.selected_run,a=e?.status_entity_id||this._config.entity,n=e?.labels||{};if(!(!this._hass||!a||!r||!t||this._submitting)){this._submitting=!0,this._feedbackText="",this._feedbackKind="";try{await this._hass.callWS({type:"call_service",domain:"kraut_control",service:"delete_snapshot",target:{entity_id:a},service_data:{file_path:t,run_id:r.run_id},return_response:!0}),this._confirmDeleteSnapshotPath=null,this._confirmLightboxDelete=!1,this._lightbox?.filePath===t&&this._closeLightbox(),rt(n.snapshot_deleted||"Photo deleted.",{host:this,kind:"success"}),await this._loadJournal(r.run_id,!0)}catch(o){let l=W(o);this._feedbackText=`${n.delete_error||"Delete failed:"} ${l}`,this._feedbackKind="is-error"}finally{this._submitting=!1}}}async _onDownloadReport(t){let e=this._payload,r=e?.status_entity_id||this._config.entity,a=e?.selected_run,n=e?.labels||{};if(!(!this._hass||!a||this._downloading)){this._downloading=!0,this._feedbackText=n.downloading||"Preparing report\u2026",this._feedbackKind="";try{let o=this._exportScope==="all"&&(e?.runs?.length??0)>1,l=o?"all":a.status==="active"?"current":a.run_id,c;if(t==="zip"){let d=o?e?.export_zip_all_url||(e?.entry_id?`/api/kraut_control/export_zip/${e.entry_id}/all`:""):a.export_zip_url||e?.export_zip_url||(e?.entry_id?`/api/kraut_control/export_zip/${e.entry_id}/${a.run_id}`:"");c=(await $r(this._hass,{url:d,growboxName:e.growbox||"Growbox",runSelection:l})).filename}else{if(!r)return;c=(await Re(this._hass,{entityId:r,growboxName:e.growbox||"Growbox",runSelection:l,format:t})).filename}let u=(n.downloaded||"Downloaded {filename}").replace("{filename}",c);this._feedbackText="",this._feedbackKind="",rt(u,{host:this,kind:"success"})}catch(o){let l=W(o);this._feedbackText=`${n.download_error||"Download failed:"} ${l}`,this._feedbackKind="is-error"}finally{this._downloading=!1}}}_setLightbox(t){if(!this._lightbox){let e=this.shadowRoot?.activeElement||(typeof document<"u"?document.activeElement:null);this._lightboxTrigger=e}this._confirmLightboxDelete=!1,this._lightbox=t,this.updateComplete.then(()=>{this.shadowRoot?.querySelector('[data-close-lightbox="true"]')?.focus?.()})}_closeLightbox(){this._lightbox=null,this._confirmLightboxDelete=!1;let t=this._lightboxTrigger;this._lightboxTrigger=null,t&&typeof t.focus=="function"&&this.updateComplete.then(()=>t.focus())}_openSnapshotLightbox(t){let r=(this._payload?.snapshots||[])[t];if(!r||!r.image_url)return;this._enqueueMediaFetch(r.image_url,{priority:!0});let n=(this._payload?.labels||{}).day_prefix||"Day",o=ue(r),l=pe(r.captured_at,this._resolvedLang());this._setLightbox({path:r.image_url,filePath:r.file_path||null,title:`${n} ${r.run_day} \xB7 ${r.phase_label}`,subtitle:[l,o].filter(Boolean).join(" \xB7 "),snapshotIndex:t})}_openPhotoUrlLightbox(t){if(!t.image_url)return;let r=(this._payload?.snapshots||[]).findIndex(c=>c.image_url===t.image_url);if(r>=0){this._openSnapshotLightbox(r);return}this._enqueueMediaFetch(t.image_url,{priority:!0});let n=(this._payload?.labels||{}).day_prefix||"Day",o=ue(t),l=pe(t.timestamp_utc,this._resolvedLang());this._setLightbox({path:t.image_url,filePath:t.file_path||t.snapshot_path||null,title:`${n} ${t.run_day??1} \xB7 ${t.phase_label}`,subtitle:[l,o].filter(Boolean).join(" \xB7 "),snapshotIndex:null})}_openTimelapseLightbox(t){if(!t.timelapse_url)return;this._enqueueMediaFetch(t.timelapse_url,{priority:!0});let e=this._payload?.labels||{};this._setLightbox({path:t.timelapse_url,filePath:null,title:`${e.timelapse_title||"Run Timelapse"} \xB7 ${t.run_id}`,subtitle:`${t.snapshot_count} ${e.photos_unit||"photos"}`,snapshotIndex:null})}_stepLightbox(t){let e=this._lightbox,r=this._payload?.snapshots||[];if(!e||e.snapshotIndex==null||r.length<2)return;let a=(e.snapshotIndex+t+r.length)%r.length;this._openSnapshotLightbox(a)}_runOptionLabel(t,e){let r=t.status==="active"?e.status_active||"Active":e.status_completed||"Archived",a=t.run_name?` \u2014 ${t.run_name}`:"";return`${t.run_id}${a} (${r} \xB7 ${t.total_days} ${e.days_unit||"d"})`}_geneticsLabel(t,e){let r=String(t||"").trim().toLowerCase();return r?r==="autoflower"?e.genetics_autoflower||"Autoflower":r==="photoperiod"?e.genetics_photoperiod||"Photoperiod":t||null:null}_shiftCalendarMonth(t){let e=new Date(this._calendarYear,this._calendarMonth0+t,1);this._calendarYear=e.getFullYear(),this._calendarMonth0=e.getMonth()}_toggleDaySelection(t){this._selectedDateKey=this._selectedDateKey===t?null:t}_togglePhaseSelection(t){this._selectedPhaseFilter=this._selectedPhaseFilter===t?null:t}_renderEditRunPanel(t,e){if(!this._editRunOpen||!this._runDraft)return m;let r=this._runDraft,a=(n,o)=>{this._runDraft&&(this._runDraft={...this._runDraft,[n]:o})};return p`
      <form
        class="jr-panel"
        data-edit-run-panel="true"
        @submit=${this._onSaveRunMetadata}
      >
        <div class="jr-panel-head">
          <span>${e.edit_run_btn||"Edit run"} · ${t.run_id}</span>
          <button
            type="button"
            class="jr-icon-btn"
            aria-label=${e.close||"Close"}
            @click=${()=>{this._editRunOpen=!1}}
          >
            <ha-icon icon="mdi:close"></ha-icon>
          </button>
        </div>

        <div class="jr-form-grid">
          <div class="jr-field">
            <label for="jr-meta-name">${e.run_name_label||"Run name"}</label>
            <input
              id="jr-meta-name"
              class="jr-input"
              type="text"
              maxlength="120"
              .value=${r.runName}
              @input=${n=>a("runName",n.target.value)}
            />
          </div>
          <div class="jr-field">
            <label for="jr-meta-cultivar">${e.cultivar_label||"Cultivar / Strain"}</label>
            <input
              id="jr-meta-cultivar"
              class="jr-input"
              type="text"
              maxlength="120"
              .value=${r.cultivar}
              @input=${n=>a("cultivar",n.target.value)}
            />
          </div>
          <div class="jr-field">
            <label for="jr-meta-breeder">${e.breeder_label||"Breeder"}</label>
            <input
              id="jr-meta-breeder"
              class="jr-input"
              type="text"
              maxlength="120"
              .value=${r.breeder}
              @input=${n=>a("breeder",n.target.value)}
            />
          </div>
          <div class="jr-field">
            <label for="jr-meta-genetics">${e.genetics_label||"Genetics"}</label>
            <select
              id="jr-meta-genetics"
              class="kc-select"
              .value=${r.geneticsType}
              @change=${n=>a("geneticsType",n.target.value)}
            >
              <option value="photoperiod" ?selected=${r.geneticsType==="photoperiod"}>
                ${e.genetics_photoperiod||"Photoperiod"}
              </option>
              <option value="autoflower" ?selected=${r.geneticsType==="autoflower"}>
                ${e.genetics_autoflower||"Autoflower"}
              </option>
            </select>
          </div>
          <div class="jr-field">
            <label for="jr-meta-plants">${e.plant_count_label||"Plants"}</label>
            <input
              id="jr-meta-plants"
              class="jr-input"
              type="number"
              min="0"
              max="500"
              step="1"
              .value=${r.plantCount}
              @input=${n=>a("plantCount",n.target.value)}
            />
          </div>
          <div class="jr-field">
            <label for="jr-meta-substrate">${e.substrate_note_label||"Substrate / Pot"}</label>
            <input
              id="jr-meta-substrate"
              class="jr-input"
              type="text"
              maxlength="160"
              .value=${r.substrateNote}
              @input=${n=>a("substrateNote",n.target.value)}
            />
          </div>
          <div class="jr-field">
            <label for="jr-meta-yield">${e.dry_yield_label||"Dry yield (g)"}</label>
            <input
              id="jr-meta-yield"
              class="jr-input"
              type="number"
              min="0"
              max="10000"
              step="0.1"
              .value=${r.dryYieldGrams}
              @input=${n=>a("dryYieldGrams",n.target.value)}
            />
          </div>
        </div>

        <div class="jr-composer-foot">
          <div class="jr-form-btns">
            <button
              type="button"
              class="jr-chip-btn"
              @click=${()=>{this._editRunOpen=!1}}
            >
              ${e.cancel_btn||"Cancel"}
            </button>
            <button
              type="submit"
              class="jr-submit-btn"
              data-save-run-meta="true"
              ?disabled=${this._savingRun}
            >
              ${this._savingRun?e.saving||"Saving\u2026":e.save_changes_btn||"Save changes"}
            </button>
          </div>
        </div>
      </form>
    `}_renderComposer(t,e,r){if(!this._composerOpen)return m;let a=t.categories||[],n=e.status==="completed",o=n||!!this._noteTimestamp.trim(),l=!o&&!!t.can_capture_snapshot_now,c=!o&&!!t.has_camera,u=!o&&!!t.has_latest_snapshot,d=t.status_entity_id||this._config.entity,h=this._submitting||!this._noteText.trim()||!d;return p`
      <form class="jr-panel jr-composer" @submit=${this._onSubmitEntry}>
        <div class="jr-panel-head">
          <span>${r.new_entry_btn||"New entry"}</span>
          <button
            type="button"
            class="jr-icon-btn"
            aria-label=${r.close||"Close"}
            @click=${()=>{this._composerOpen=!1}}
          >
            <ha-icon icon="mdi:close"></ha-icon>
          </button>
        </div>

        <div class="jr-cat-pills" role="group" aria-label=${r.category_label||"Category"}>
          ${a.map(g=>{let b=Je[g.id]||"#607d8b",f=this._category===g.id;return p`
              <button
                type="button"
                class="jr-cat-pill ${f?"is-selected":""}"
                style="--cat-color: ${b}"
                data-journal-cat=${g.id}
                aria-pressed=${f?"true":"false"}
                @click=${()=>{this._category=g.id}}
              >
                <span class="jr-dot"></span>
                ${g.label}
              </button>
            `})}
        </div>

        <textarea
          class="jr-textarea"
          id="jr-note-input"
          aria-label=${r.note_placeholder||"Grow journal note"}
          maxlength="1000"
          placeholder=${r.note_placeholder||"Add a quick grow note (feeding, training, observation)\u2026"}
          .value=${this._noteText}
          @input=${g=>{this._noteText=g.target?.value||""}}
        ></textarea>

        <div class="jr-field">
          <label for="jr-composer-ts">
            ${r.date_time_label||"Date & time (optional, for backdating)"}
          </label>
          <input
            id="jr-composer-ts"
            class="jr-input"
            type="datetime-local"
            data-composer-timestamp="true"
            .value=${this._noteTimestamp}
            @input=${g=>{this._noteTimestamp=g.target?.value||"",this._noteTimestamp.trim()&&(this._photoMode="none")}}
          />
          <span class="jr-field-hint">
            ${n?r.backdate_archived_hint||"Select a date & time within this archived run":r.date_time_now_hint||"Leave empty for now"}
          </span>
        </div>

        <div class="jr-composer-foot">
          <div class="jr-photo-opts">
            ${l?p`
                  <button
                    type="button"
                    class="jr-chip-btn ${this._photoMode==="capture"?"is-active":""}"
                    data-photo-mode="capture"
                    aria-pressed=${this._photoMode==="capture"?"true":"false"}
                    @click=${()=>{this._photoMode=this._photoMode==="capture"?"none":"capture"}}
                  >
                    <ha-icon icon="mdi:camera-outline"></ha-icon>
                    ${r.attach_live_photo||"Attach live photo"}
                  </button>
                `:c?p`
                    <span class="jr-guard-note" data-dark-guard="true">
                      <ha-icon icon="mdi:weather-night"></ha-icon>
                      ${t.dark_period_light_leak_guard?r.dark_guard_flowering||"Flowering dark period \u2014 live camera photo blocked":r.dark_guard_night||"Lights off \u2014 live photo disabled"}
                    </span>
                  `:m}
            ${u?p`
                  <button
                    type="button"
                    class="jr-chip-btn ${this._photoMode==="latest"?"is-active":""}"
                    data-photo-mode="latest"
                    aria-pressed=${this._photoMode==="latest"?"true":"false"}
                    @click=${()=>{this._photoMode=this._photoMode==="latest"?"none":"latest"}}
                  >
                    <ha-icon icon="mdi:image-outline"></ha-icon>
                    ${r.link_latest_photo||"Link latest snapshot"}
                  </button>
                `:m}
          </div>

          <div class="jr-form-btns">
            <button
              type="button"
              class="jr-chip-btn"
              @click=${()=>{this._composerOpen=!1}}
            >
              ${r.cancel_btn||"Cancel"}
            </button>
            <button type="submit" class="jr-submit-btn" ?disabled=${h}>
              ${this._submitting?r.saving||"Saving\u2026":r.add_btn||"Add entry"}
            </button>
          </div>
        </div>
      </form>
    `}_renderMacroTimeline(t,e){if(!t.segments.length&&!t.days.length)return m;let r=this._resolvedLang(),a=e.day_prefix||"Day",n=e.days_unit||"d",o=(e.weekdays_short||"Mo,Tu,We,Th,Fr,Sa,Su").split(",").map(c=>c.trim()).filter(Boolean),l=this._calendarOpen?vi(this._calendarYear,this._calendarMonth0,t.daysByDate,t.startDateKey,t.endDateKey):[];return p`
      <div class="jr-macro-wrap" data-macro-timeline="true">
        <div class="jr-macro-head">
          <span class="jr-macro-head-left">
            <ha-icon icon="mdi:chart-timeline-variant"></ha-icon>
            ${e.timeline_bar_heading||"Grow Timeline"} · ${a} 1–${t.totalDays}
          </span>
          <button
            type="button"
            class="jr-chip-btn ${this._calendarOpen?"is-active":""}"
            data-toggle-calendar="true"
            aria-expanded=${this._calendarOpen?"true":"false"}
            @click=${()=>{this._calendarOpen=!this._calendarOpen}}
          >
            <ha-icon icon="mdi:calendar-month-outline"></ha-icon>
            ${e.calendar_toggle||"Calendar"}
          </button>
        </div>

        <div class="jr-macro-bar-wrap">
          <div class="jr-macro-bar" role="group" aria-label=${e.timeline_bar_heading||"Grow Timeline"}>
            ${t.segments.map(c=>{let u=this._selectedPhaseFilter===c.phase,d=this._selectedPhaseFilter!==null&&!u;return p`
                <button
                  type="button"
                  class="jr-macro-seg ${u?"is-selected":""} ${d?"is-dimmed":""}"
                  style="width:${c.widthPct.toFixed(2)}%;background:${c.color}"
                  data-macro-phase=${c.phase}
                  aria-pressed=${u?"true":"false"}
                  title=${`${c.phaseLabel} (${c.durationDays} ${n})`}
                  @click=${()=>this._togglePhaseSelection(c.phase)}
                >
                  ${c.widthPct>=14?c.phaseLabel:""}
                </button>
              `})}
          </div>

          ${t.days.length?p`
                <div class="jr-macro-markers">
                  ${t.days.map(c=>{let u=c.hasMilestone?"is-milestone":c.photoCount>0&&c.noteCount===0?"is-photo":"",d=this._selectedDateKey===c.dateKey,h=`${a} ${c.runDay} (${de(c.dateKey,r)}) \xB7 ${c.photoCount} \u{1F4F7} \xB7 ${c.noteCount} \u{1F4DD}`;return p`
                      <button
                        type="button"
                        class="jr-marker-btn ${u} ${d?"is-selected":""}"
                        style="left:${c.positionPct.toFixed(2)}%"
                        data-macro-day=${c.dateKey}
                        aria-label=${h}
                        title=${h}
                        @click=${()=>this._toggleDaySelection(c.dateKey)}
                      ></button>
                    `})}
                </div>
              `:m}
        </div>

        ${t.segments.length?p`
              <div class="jr-macro-legend">
                ${t.segments.map(c=>{let u=this._selectedPhaseFilter===c.phase;return p`
                    <button
                      type="button"
                      class="jr-phase-pill ${u?"is-selected":""}"
                      data-legend-phase=${c.phase}
                      aria-pressed=${u?"true":"false"}
                      @click=${()=>this._togglePhaseSelection(c.phase)}
                    >
                      <span class="jr-dot" style="--cat-color:${c.color}"></span>
                      ${c.phaseLabel} · ${c.durationDays} ${n}
                    </button>
                  `})}
              </div>
            `:m}

        ${t.days.length?p`
              <div class="jr-day-strip" role="group" aria-label=${e.day_summary_heading||"Daily summary"}>
                ${t.days.map(c=>{let u=this._selectedDateKey===c.dateKey;return p`
                    <button
                      type="button"
                      class="jr-day-chip ${u?"is-selected":""}"
                      data-day-chip=${c.dateKey}
                      aria-pressed=${u?"true":"false"}
                      @click=${()=>this._toggleDaySelection(c.dateKey)}
                    >
                      <span>${a} ${c.runDay} · ${de(c.dateKey,r)}</span>
                      <span class="jr-day-dots">
                        ${c.photoCount>0?p`<span class="jr-mini-dot is-photo"></span>`:m}
                        ${c.noteCount>0?p`<span class="jr-mini-dot is-note"></span>`:m}
                        ${c.hasMilestone?p`<span class="jr-mini-dot is-milestone"></span>`:m}
                      </span>
                    </button>
                  `})}
              </div>
            `:m}

        ${this._calendarOpen?p`
              <div class="jr-cal-wrap" data-calendar-grid="true">
                <div class="jr-cal-nav">
                  <button
                    type="button"
                    class="jr-icon-btn"
                    data-cal-prev="true"
                    aria-label=${e.prev_month||"Previous month"}
                    @click=${()=>this._shiftCalendarMonth(-1)}
                  >
                    <ha-icon icon="mdi:chevron-left"></ha-icon>
                  </button>
                  <span>
                    ${_i(this._calendarYear,this._calendarMonth0,r)}
                  </span>
                  <button
                    type="button"
                    class="jr-icon-btn"
                    data-cal-next="true"
                    aria-label=${e.next_month||"Next month"}
                    @click=${()=>this._shiftCalendarMonth(1)}
                  >
                    <ha-icon icon="mdi:chevron-right"></ha-icon>
                  </button>
                </div>
                <div class="jr-cal-grid">
                  ${o.map(c=>p`<div class="jr-cal-wd">${c}</div>`)}
                  ${l.map(c=>{if(!c.dateKey||c.dayNum===null)return p`<div class="jr-cal-cell" aria-hidden="true"></div>`;let u=c.bucket,d=this._selectedDateKey===c.dateKey,h=["jr-cal-cell",c.inRunRange?"is-in-run":"",u?"has-activity":"",d?"is-selected":""].filter(Boolean).join(" ");return p`
                      <button
                        type="button"
                        class=${h}
                        ?disabled=${!u}
                        data-cal-day=${c.dateKey}
                        aria-pressed=${d?"true":"false"}
                        @click=${()=>{u&&this._toggleDaySelection(c.dateKey)}}
                      >
                        <span>${c.dayNum}</span>
                        ${u?p`
                              <span class="jr-day-dots">
                                ${u.photoCount>0?p`<span class="jr-mini-dot is-photo"></span>`:m}
                                ${u.noteCount>0?p`<span class="jr-mini-dot is-note"></span>`:m}
                                ${u.hasMilestone?p`<span class="jr-mini-dot is-milestone"></span>`:m}
                              </span>
                            `:m}
                      </button>
                    `})}
                </div>
              </div>
            `:m}
      </div>
    `}_renderDaySummary(t,e){if(!t)return m;let r=this._resolvedLang(),a=e.day_prefix||"Day",n=t.climateSummary,o=n?Qe(n.tempMin,n.tempAvg,n.tempMax,1," \xB0C"):null,l=n?Qe(n.rhMin,n.rhAvg,n.rhMax,0,"% RH"):null,c=n?Qe(n.vpdMin,n.vpdAvg,n.vpdMax,2," kPa"):null,u=this._payload?.snapshots||[];return p`
      <div class="jr-day-summary" data-day-summary="true">
        <div class="jr-day-summary-head">
          <div class="jr-day-summary-title">
            <ha-icon icon="mdi:calendar-today"></ha-icon>
            <span>
              ${a} ${t.runDay} · ${de(t.dateKey,r)}
              ${t.phaseLabel?` \xB7 ${t.phaseLabel}`:""}
            </span>
          </div>
          <button
            type="button"
            class="jr-chip-btn is-active"
            data-clear-day-filter="true"
            @click=${()=>{this._selectedDateKey=null}}
          >
            ${e.all_days_label||"All days"} ✕
          </button>
        </div>

        <div class="jr-day-climate-grid">
          <span>
            <strong>
              ${(e.day_photos_count||"{count} photo(s)").replace("{count}",String(t.photoCount))}
            </strong>
            ·
            <strong>
              ${(e.day_notes_count||"{count} note(s)").replace("{count}",String(t.noteCount))}
            </strong>
          </span>
          ${o||l||c?p`
                <span>
                  ${e.day_climate_label||"Day climate"}:
                  ${[o,l,c].filter(Boolean).join(" \xB7 ")}
                </span>
              `:p`<span>${e.day_no_climate||"No climate samples recorded on this day."}</span>`}
        </div>

        ${t.snapshots.length?p`
              <div class="jr-strip">
                ${t.snapshots.map(d=>{let h=u.findIndex(b=>b.file_path===d.file_path),g=d.image_url?this._mediaUrls[d.image_url]:null;return p`
                    <button
                      type="button"
                      class="jr-thumb-card"
                      data-media-path=${d.image_url||m}
                      @click=${()=>{h>=0&&this._openSnapshotLightbox(h)}}
                    >
                      ${g?p`<img
                            class="jr-thumb-img"
                            src=${g}
                            alt=${`${a} ${d.run_day}`}
                            @error=${()=>this._onImageError(d.image_url)}
                          />`:p`<div class="jr-thumb-placeholder">
                            <ha-icon icon="mdi:camera-outline"></ha-icon>
                          </div>`}
                      <div class="jr-thumb-meta">
                        ${pe(d.captured_at,r)}
                      </div>
                    </button>
                  `})}
              </div>
            `:m}
      </div>
    `}_renderGallery(t,e,r,a){let n=e.status==="active"&&!!t.has_camera;if(!r.length&&!e.timelapse_url&&!n)return m;let o=a.day_prefix||"Day",l=!!t.can_capture_snapshot_now,c=t.dark_period_light_leak_guard?a.dark_guard_flowering||"Flowering dark period \u2014 live camera photo blocked":a.dark_guard_night||"Lights off \u2014 live camera photo disabled";return p`
      <div class="jr-gallery-wrap">
        <div class="jr-subhead">
          <span class="jr-subhead-title">
            <ha-icon icon="mdi:camera-burst"></ha-icon>
            ${a.photos_heading||"Photo Timeline"} (${r.length})
          </span>
          <div class="jr-subhead-actions">
            ${n?p`
                  <button
                    type="button"
                    class="jr-chip-btn"
                    data-capture-snapshot="true"
                    ?disabled=${!l||this._capturingSnapshot}
                    @click=${this._onCaptureSnapshotNow}
                  >
                    <ha-icon icon="mdi:camera-outline"></ha-icon>
                    ${this._capturingSnapshot?a.snapshot_capturing||"Capturing\u2026":a.snapshot_now_btn||"Snapshot now"}
                  </button>
                  ${l?m:p`
                        <kc-tooltip
                          label=${a.snapshot_now_btn||"Snapshot now"}
                          text=${c}
                        ></kc-tooltip>
                      `}
                `:m}
            ${e.timelapse_url?p`
                  <button
                    type="button"
                    class="jr-chip-btn"
                    data-open-timelapse="true"
                    @click=${()=>this._openTimelapseLightbox(e)}
                  >
                    <ha-icon icon="mdi:play-circle-outline"></ha-icon>
                    ${a.play_timelapse||"Play Timelapse GIF"}
                  </button>
                `:m}
          </div>
        </div>
        ${r.length?p`
              <div class="jr-strip">
                ${r.map((u,d)=>{let h=u.image_url?this._mediaUrls[u.image_url]:null,g=ue(u);return p`
                    <button
                      type="button"
                      class="jr-thumb-card"
                      data-snap-idx=${String(d)}
                      data-media-path=${u.image_url||m}
                      @click=${()=>this._openSnapshotLightbox(d)}
                    >
                      ${h?p`<img
                            class="jr-thumb-img"
                            src=${h}
                            alt=${`${o} ${u.run_day} ${u.phase_label}`}
                            @error=${()=>this._onImageError(u.image_url)}
                          />`:p`<div class="jr-thumb-placeholder">
                            <ha-icon icon="mdi:camera-outline"></ha-icon>
                          </div>`}
                      <div class="jr-thumb-meta">
                        <strong>${o} ${u.run_day}</strong> · ${u.phase_label}
                      </div>
                      ${g?p`<div class="jr-thumb-meta">${g}</div>`:m}
                    </button>
                  `})}
              </div>
            `:m}
      </div>
    `}_renderTimelineItem(t,e,r){let a=this._resolvedLang(),n=pe(t.timestamp_utc,a),o=r.day_prefix||"Day",l=ue(t),c=t.image_url?this._mediaUrls[t.image_url]:null;if(t.kind==="phase"){let f=t.duration_days!=null?`${t.duration_days} ${r.days_unit||"d"}`:r.phase_ongoing||"ongoing";return p`
        <div class="jr-item is-phase" data-timeline-kind="phase">
          <div class="jr-item-body">
            <div class="jr-item-top">
              <span class="jr-badge">
                <ha-icon icon="mdi:sprout-outline"></ha-icon>
                ${t.phase_label} · ${f}
              </span>
              <span>${n}</span>
            </div>
            ${t.custom_recipe_name?p`<div class="jr-climate-line">
                  ${r.recipe_label||"Recipe"}: ${t.custom_recipe_name}
                </div>`:m}
          </div>
        </div>
      `}if(t.kind==="snapshot"){let f=t.file_path||"",y=!!f&&this._confirmDeleteSnapshotPath===f;return p`
        <div class="jr-item is-snapshot" data-timeline-kind="snapshot">
          <div class="jr-item-body">
            <div class="jr-item-top">
              <span class="jr-badge">
                <ha-icon icon="mdi:camera-outline"></ha-icon>
                ${o} ${t.run_day??1} · ${t.phase_label}
              </span>
              <span class="jr-item-right">
                <span>${n}</span>
                ${f?p`
                      <button
                        type="button"
                        class="jr-icon-btn is-danger"
                        data-delete-snapshot=${f}
                        aria-label=${r.delete_snapshot_btn||"Delete photo"}
                        title=${r.delete_snapshot_btn||"Delete photo"}
                        @click=${()=>{this._confirmDeleteSnapshotPath=y?null:f}}
                      >
                        <ha-icon icon="mdi:trash-can-outline"></ha-icon>
                      </button>
                    `:m}
              </span>
            </div>
            ${l?p`<div class="jr-climate-line">${l}</div>`:m}
            ${y?p`
                  <div class="jr-confirm-bar" data-confirm-delete-snapshot=${f}>
                    <span>${r.confirm_delete_snapshot||"Delete this photo permanently?"}</span>
                    <span class="jr-confirm-actions">
                      <button
                        type="button"
                        class="jr-chip-btn"
                        @click=${()=>{this._confirmDeleteSnapshotPath=null}}
                      >
                        ${r.cancel_btn||"Cancel"}
                      </button>
                      <button
                        type="button"
                        class="jr-chip-btn is-danger"
                        data-confirm-snapshot-yes=${f}
                        ?disabled=${this._submitting}
                        @click=${()=>this._onDeleteSnapshot(f)}
                      >
                        ${r.confirm_yes||"Delete"}
                      </button>
                    </span>
                  </div>
                `:m}
          </div>
          ${t.image_url?p`
                <button
                  type="button"
                  class="jr-inline-photo"
                  data-media-path=${t.image_url}
                  aria-label=${r.open_photo||"Open photo"}
                  @click=${()=>this._openPhotoUrlLightbox(t)}
                >
                  ${c?p`<img
                        src=${c}
                        alt=${t.phase_label}
                        @error=${()=>this._onImageError(t.image_url)}
                      />`:p`<ha-icon icon="mdi:camera-outline"></ha-icon>`}
                </button>
              `:m}
        </div>
      `}let u=Je[t.category||"note"]||"#607d8b",d=t.entry_id||"",h=!!d&&this._editingEntry?.entryId===d,g=!!d&&this._confirmDeleteEntryId===d,b=e.categories||[];return p`
      <div
        class="jr-item is-journal"
        style="--cat-color: ${u}"
        data-timeline-kind="journal"
        data-entry-id=${d||m}
      >
        <div class="jr-item-body">
          <div class="jr-item-top">
            <span class="jr-badge">
              <span class="jr-dot" style="--cat-color: ${u}"></span>
              ${t.category_label||t.category} · ${o} ${t.run_day??1} ·
              ${t.phase_label}
            </span>
            <span class="jr-item-right">
              <span>${n}</span>
              ${d?p`
                    <button
                      type="button"
                      class="jr-icon-btn"
                      data-edit-entry=${d}
                      aria-label=${r.edit_entry_btn||"Edit entry"}
                      title=${r.edit_entry_btn||"Edit entry"}
                      @click=${()=>{h?this._editingEntry=null:this._startEditEntry(t)}}
                    >
                      <ha-icon icon="mdi:pencil-outline"></ha-icon>
                    </button>
                    <button
                      type="button"
                      class="jr-icon-btn is-danger"
                      data-delete-entry=${d}
                      aria-label=${r.delete_entry_btn||"Delete entry"}
                      title=${r.delete_entry_btn||"Delete entry"}
                      @click=${()=>{this._editingEntry=null,this._confirmDeleteEntryId=g?null:d}}
                    >
                      <ha-icon icon="mdi:trash-can-outline"></ha-icon>
                    </button>
                  `:m}
            </span>
          </div>

          ${h&&this._editingEntry?p`
                <form
                  class="jr-panel"
                  data-edit-entry-form=${d}
                  @submit=${this._onSaveEntryEdit}
                >
                  <div class="jr-cat-pills">
                    ${b.map(f=>{let y=Je[f.id]||"#607d8b",L=this._editingEntry?.category===f.id;return p`
                        <button
                          type="button"
                          class="jr-cat-pill ${L?"is-selected":""}"
                          style="--cat-color: ${y}"
                          data-edit-cat=${f.id}
                          @click=${()=>{this._editingEntry&&(this._editingEntry={...this._editingEntry,category:f.id})}}
                        >
                          <span class="jr-dot"></span>
                          ${f.label}
                        </button>
                      `})}
                  </div>
                  <textarea
                    class="jr-textarea"
                    data-edit-text=${d}
                    maxlength="1000"
                    .value=${this._editingEntry.text}
                    @input=${f=>{this._editingEntry&&(this._editingEntry={...this._editingEntry,text:f.target.value})}}
                  ></textarea>
                  <div class="jr-field">
                    <label>${r.date_time_label||"Date & time"}</label>
                    <input
                      class="jr-input"
                      type="datetime-local"
                      data-edit-ts=${d}
                      .value=${this._editingEntry.timestampLocal}
                      @input=${f=>{this._editingEntry&&(this._editingEntry={...this._editingEntry,timestampLocal:f.target.value})}}
                    />
                  </div>
                  <div class="jr-composer-foot">
                    <div class="jr-form-btns">
                      <button
                        type="button"
                        class="jr-chip-btn"
                        @click=${()=>{this._editingEntry=null}}
                      >
                        ${r.cancel_btn||"Cancel"}
                      </button>
                      <button
                        type="submit"
                        class="jr-submit-btn"
                        data-save-entry-edit=${d}
                        ?disabled=${this._submitting||!this._editingEntry.text.trim()}
                      >
                        ${r.save_changes_btn||"Save changes"}
                      </button>
                    </div>
                  </div>
                </form>
              `:p`<div class="jr-item-text">${t.text}</div>`}

          ${l?p`<div class="jr-climate-line">${l}</div>`:m}

          ${g?p`
                <div class="jr-confirm-bar" data-confirm-delete-entry=${d}>
                  <span>${r.confirm_delete_entry||"Delete this journal entry?"}</span>
                  <span class="jr-confirm-actions">
                    <button
                      type="button"
                      class="jr-chip-btn"
                      @click=${()=>{this._confirmDeleteEntryId=null}}
                    >
                      ${r.cancel_btn||"Cancel"}
                    </button>
                    <button
                      type="button"
                      class="jr-chip-btn is-danger"
                      data-confirm-entry-yes=${d}
                      ?disabled=${this._submitting}
                      @click=${()=>this._onDeleteEntry(d)}
                    >
                      ${r.confirm_yes||"Delete"}
                    </button>
                  </span>
                </div>
              `:m}
        </div>
        ${t.image_url?p`
              <button
                type="button"
                class="jr-inline-photo"
                data-media-path=${t.image_url}
                aria-label=${r.open_photo||"Open photo"}
                @click=${()=>this._openPhotoUrlLightbox(t)}
              >
                ${c?p`<img
                      src=${c}
                      alt=${t.phase_label}
                      @error=${()=>this._onImageError(t.image_url)}
                    />`:p`<ha-icon icon="mdi:camera-outline"></ha-icon>`}
              </button>
            `:m}
      </div>
    `}_renderLightbox(t){let e=this._lightbox;if(!e)return m;let r=this._payload?.snapshots||[],a=e.snapshotIndex!=null&&r.length>1,n=!!e.filePath;return p`
      <div
        class="jr-lightbox-backdrop"
        role="dialog"
        aria-modal="true"
        aria-labelledby="jr-lb-title"
        @click=${o=>{o.target===o.currentTarget&&this._closeLightbox()}}
      >
        <div class="jr-lightbox-dialog">
          <div class="jr-lightbox-head">
            <div>
              <div class="jr-lightbox-title" id="jr-lb-title">${e.title}</div>
              ${e.subtitle?p`<div class="jr-lightbox-sub">${e.subtitle}</div>`:m}
            </div>
            <div class="jr-lightbox-head-actions">
              ${n?p`
                    <button
                      type="button"
                      class="jr-chip-btn is-danger"
                      data-lightbox-delete="true"
                      aria-label=${t.delete_snapshot_btn||"Delete photo"}
                      @click=${()=>{this._confirmLightboxDelete=!this._confirmLightboxDelete}}
                    >
                      <ha-icon icon="mdi:trash-can-outline"></ha-icon>
                      ${t.delete_snapshot_btn||"Delete photo"}
                    </button>
                  `:m}
              <button
                type="button"
                class="jr-chip-btn"
                data-close-lightbox="true"
                @click=${()=>{this._closeLightbox()}}
              >
                ✕ ${t.close||"Close"}
              </button>
            </div>
          </div>

          ${n&&this._confirmLightboxDelete?p`
                <div class="jr-lightbox-confirm">
                  <div class="jr-confirm-bar" data-confirm-lightbox-delete="true">
                    <span>${t.confirm_delete_snapshot||"Delete this photo permanently?"}</span>
                    <span class="jr-confirm-actions">
                      <button
                        type="button"
                        class="jr-chip-btn"
                        @click=${()=>{this._confirmLightboxDelete=!1}}
                      >
                        ${t.cancel_btn||"Cancel"}
                      </button>
                      <button
                        type="button"
                        class="jr-chip-btn is-danger"
                        data-confirm-lightbox-yes="true"
                        ?disabled=${this._submitting}
                        @click=${()=>{e.filePath&&this._onDeleteSnapshot(e.filePath)}}
                      >
                        ${t.confirm_yes||"Delete"}
                      </button>
                    </span>
                  </div>
                </div>
              `:m}

          <div class="jr-lightbox-stage">
            ${this._mediaUrls[e.path]?p`<img
                  src=${this._mediaUrls[e.path]}
                  alt=${e.title}
                  @error=${()=>this._onImageError(e.path)}
                />`:p`<div class="jr-thumb-placeholder">
                  <ha-icon icon="mdi:camera-outline"></ha-icon>
                </div>`}
          </div>
          ${a?p`
                <div class="jr-lightbox-nav">
                  <button
                    type="button"
                    class="jr-chip-btn"
                    @click=${()=>this._stepLightbox(-1)}
                  >
                    ← ${t.prev||"Previous"}
                  </button>
                  <span class="jr-lightbox-sub">
                    ${(e.snapshotIndex??0)+1} / ${r.length}
                  </span>
                  <button
                    type="button"
                    class="jr-chip-btn"
                    @click=${()=>this._stepLightbox(1)}
                  >
                    ${t.next||"Next"} →
                  </button>
                </div>
              `:m}
        </div>
      </div>
    `}render(){let t=this._payload,e=t?.labels||{},r=this._config.show_header!==!1;if(this._error)return p`<ha-card><div class="jr-empty" role="alert">${this._error}</div></ha-card>`;if(!t)return p`<ha-card><div class="jr-empty">${e.loading||"Loading journal\u2026"}</div></ha-card>`;if(!t.found||!t.selected_run)return p`
        <ha-card>
          <div class="jr-empty">
            ${t.empty_message||e.empty_no_growbox||"No loaded KrautControl growbox found."}
          </div>
        </ha-card>
      `;let a=t.selected_run,n=t.runs||[a],o=bi(a,t.phases,t.snapshots,t.timeline),l=this._selectedDateKey?o.daysByDate.get(this._selectedDateKey):void 0,u=(t.timeline||[]).filter(S=>!(this._filter!=="all"&&S.kind!==this._filter||this._selectedPhaseFilter&&S.phase!==this._selectedPhaseFilter||this._selectedDateKey&&Ot(S.timestamp_utc)!==this._selectedDateKey)),d=this._newestFirst?u:[...u].reverse(),h=this._downloading||!(t.status_entity_id||this._config.entity),g=!!(a.export_zip_url||t.export_zip_url||t.entry_id),b=this._geneticsLabel(a.genetics_type,e),f=String(a.genetics_type||"").trim().toLowerCase()==="autoflower",y=[];a.cultivar&&y.push(p`<span class="jr-meta-item"><strong>${a.cultivar}</strong></span>`),a.breeder&&y.push(p`<span class="jr-meta-item">${a.breeder}</span>`),typeof a.plant_count=="number"&&a.plant_count>0&&y.push(p`<span class="jr-meta-item">${a.plant_count} ${e.plants_unit||"plants"}</span>`),a.substrate_note&&y.push(p`<span class="jr-meta-item">${a.substrate_note}</span>`);let L=this._selectedPhaseFilter?o.segments.find(S=>S.phase===this._selectedPhaseFilter)?.phaseLabel||this._selectedPhaseFilter:null;return p`
      <ha-card>
        ${r?p`
              <div class="jr-header">
                <div class="jr-title">
                  <ha-icon icon="mdi:notebook-edit-outline"></ha-icon>
                  ${e.title||"Grow Journal & Timeline"} · ${t.growbox}
                </div>
              </div>
            `:m}

        <div class="jr-toolbar">
          <div class="jr-run-controls">
            <select
              class="jr-select kc-select"
              id="jr-run-select"
              aria-label=${e.run_switcher_label||"Select grow run"}
              .value=${a.run_id}
              @change=${this._onRunSwitch}
            >
              ${n.map(S=>p`
                  <option value=${S.run_id} ?selected=${S.run_id===a.run_id}>
                    ${this._runOptionLabel(S,e)}
                  </option>
                `)}
            </select>

            <button
              type="button"
              class="jr-chip-btn ${this._editRunOpen?"is-active":""}"
              data-toggle-edit-run="true"
              aria-expanded=${this._editRunOpen?"true":"false"}
              @click=${()=>this._toggleEditRun(a)}
            >
              <ha-icon icon="mdi:pencil-outline"></ha-icon>
              ${e.edit_run_btn||"Edit run"}
            </button>
          </div>

          <div class="jr-actions-right">
            <button
              type="button"
              class="jr-chip-btn is-primary"
              data-toggle-composer="true"
              aria-expanded=${this._composerOpen?"true":"false"}
              @click=${()=>this._toggleComposer(a)}
            >
              <ha-icon icon=${this._composerOpen?"mdi:minus":"mdi:plus"}></ha-icon>
              ${e.new_entry_btn||"New entry"}
            </button>

            <div class="jr-dl-group">
              ${n.length>1?p`
                    <button
                      type="button"
                      class="jr-chip-btn ${this._exportScope==="all"?"is-active":""}"
                      data-export-scope="true"
                      aria-pressed=${this._exportScope==="all"?"true":"false"}
                      @click=${()=>{this._exportScope=this._exportScope==="all"?"run":"all"}}
                    >
                      ${this._exportScope==="all"?e.export_scope_all||"All runs":e.export_scope_run||"This run"}
                    </button>
                  `:m}
              <button
                type="button"
                class="jr-chip-btn"
                data-journal-export="markdown"
                ?disabled=${h}
                @click=${()=>this._onDownloadReport("markdown")}
              >
                <ha-icon icon="mdi:download-outline"></ha-icon>
                MD
              </button>
              <button
                type="button"
                class="jr-chip-btn"
                data-journal-export="json"
                ?disabled=${h}
                @click=${()=>this._onDownloadReport("json")}
              >
                <ha-icon icon="mdi:download-outline"></ha-icon>
                JSON
              </button>
              ${g?p`
                    <button
                      type="button"
                      class="jr-chip-btn"
                      data-journal-export="zip"
                      ?disabled=${this._downloading}
                      @click=${()=>this._onDownloadReport("zip")}
                    >
                      <ha-icon icon="mdi:folder-zip-outline"></ha-icon>
                      ${e.export_zip_btn||"ZIP"}
                    </button>
                    <kc-tooltip
                      label=${e.export_zip_btn||"ZIP"}
                      text=${e.export_zip_tooltip||"ZIP bundle with Markdown, JSON, photos & timelapse"}
                    ></kc-tooltip>
                  `:m}
            </div>
          </div>
        </div>

        <div class="jr-kpis">
          <span class="jr-kpi ${a.status==="active"?"is-active-run":""}">
            <ha-icon
              icon=${a.status==="active"?"mdi:check-circle-outline":"mdi:archive-check-outline"}
            ></ha-icon>
            ${a.status==="active"?a.active_phase_label||e.status_active||"Active":e.status_completed||"Archived"}
          </span>
          ${b?p`
                <span
                  class="jr-kpi is-genetics ${f?"is-auto":""}"
                  data-genetics-badge="true"
                  data-genetics-type=${String(a.genetics_type||"")}
                >
                  <ha-icon
                    icon=${f?"mdi:sprout":"mdi:sun-clock-outline"}
                  ></ha-icon>
                  ${b}
                </span>
              `:m}
          <span class="jr-kpi">${e.day_prefix||"Day"} ${a.total_days}</span>
          ${a.flower_days>0?p`
                <span class="jr-kpi">
                  <ha-icon icon="mdi:flower-outline"></ha-icon>
                  ${a.flower_days} ${e.days_unit||"d"}
                </span>
              `:m}
          <span class="jr-kpi">
            <ha-icon icon="mdi:flash-outline"></ha-icon>
            ${a.total_energy_kwh} kWh
          </span>
          ${typeof a.dry_yield_grams=="number"&&a.dry_yield_grams>0?p`
                <span class="jr-kpi" data-yield-badge="true">
                  <ha-icon icon="mdi:scale-balance"></ha-icon>
                  ${a.dry_yield_grams} ${e.yield_unit||"g dry"}
                </span>
              `:m}
          ${typeof a.yield_grams_per_kwh=="number"&&Number.isFinite(a.yield_grams_per_kwh)?p`
                <span class="jr-kpi is-efficiency" data-efficiency-badge="true">
                  ${a.yield_grams_per_kwh.toFixed(2)} g/kWh
                </span>
              `:m}
          ${a.average_stability_score!=null?p`
                <span class="jr-kpi">
                  <ha-icon icon="mdi:shield-check-outline"></ha-icon>
                  ${a.average_stability_score}%
                </span>
              `:m}
          <span class="jr-kpi">
            <ha-icon icon="mdi:note-text-outline"></ha-icon>
            ${a.journal_count}
          </span>
          <span class="jr-kpi">
            <ha-icon icon="mdi:camera-outline"></ha-icon>
            ${a.snapshot_count}
          </span>
        </div>

        ${y.length?p`<div class="jr-meta-line" data-run-meta-line="true">${y}</div>`:m}

        ${this._renderEditRunPanel(a,e)}
        ${this._renderComposer(t,a,e)}

        ${this._feedbackText&&(this._feedbackKind==="is-error"||this._feedbackKind==="is-warn")?p`<div
              class="jr-feedback kc-alert ${this._feedbackKind}"
              role=${this._feedbackKind==="is-error"?"alert":"status"}
            >
              <span>${this._feedbackText}</span>
              <button
                type="button"
                class="kc-alert-dismiss"
                aria-label="Dismiss"
                @click=${()=>{this._feedbackText="",this._feedbackKind=""}}
              >
                ✕
              </button>
            </div>`:this._feedbackText?p`<div class="jr-feedback ${this._feedbackKind}" role="status">
                ${this._feedbackText}
              </div>`:m}

        ${this._renderMacroTimeline(o,e)}
        ${this._renderDaySummary(l,e)}

        ${a.notes?p`<div class="jr-run-notes">
              <strong>${e.closing_notes||"Closing notes"}:</strong> ${a.notes}
            </div>`:m}

        ${this._renderGallery(t,a,t.snapshots||[],e)}

        <div class="jr-filters">
          <div class="jr-filter-pills">
            ${[["all",e.filter_all||"All"],["journal",e.filter_notes||"Notes"],["phase",e.filter_phases||"Phases"],["snapshot",e.filter_photos||"Photos"]].map(([S,R])=>p`
                <button
                  type="button"
                  class="jr-chip-btn ${this._filter===S?"is-active":""}"
                  data-filter=${S}
                  aria-pressed=${this._filter===S?"true":"false"}
                  @click=${()=>{this._filter=S}}
                >
                  ${R}
                </button>
              `)}
            ${L?p`
                  <button
                    type="button"
                    class="jr-chip-btn is-active"
                    data-clear-phase-filter="true"
                    @click=${()=>{this._selectedPhaseFilter=null}}
                  >
                    ${L} ✕
                  </button>
                `:m}
          </div>
          <button
            type="button"
            class="jr-chip-btn"
            data-toggle-sort="true"
            aria-pressed=${this._newestFirst?"true":"false"}
            @click=${()=>{this._newestFirst=!this._newestFirst}}
          >
            ${this._newestFirst?`\u2193 ${e.sort_newest||"Newest"}`:`\u2191 ${e.sort_oldest||"Oldest"}`}
          </button>
        </div>

        ${d.length?p`
              <div class="jr-timeline">
                ${d.map(S=>this._renderTimelineItem(S,t,e))}
              </div>
            `:p`<div class="jr-empty">${e.empty_timeline||"No journal entries or milestones yet."}</div>`}
      </ha-card>
      ${this._renderLightbox(e)}
    `}};J("kraut-control-journal-card",Xe);it({type:"kraut-control-journal-card",name:"KrautControl Grow Journal & Photo Timeline",description:"Run switcher, editable run metadata, backdatable grow notes with automatic climate context, two-level interactive phase/calendar timeline, authenticated camera snapshot gallery, and MD/JSON/ZIP downloads.",preview:!0});
