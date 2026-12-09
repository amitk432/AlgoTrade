import{j as e}from"./jsx-runtime-DFAAy_2V.js";import{r as x,R as ae}from"./index-Bc2G9s8g.js";import{i as ne,c as S}from"./cn-DBnS99M3.js";import{I as T}from"./Icon-C1K33pet.js";const ce=x.forwardRef(({label:t,hint:r,error:a,state:o="default",size:y="md",leftIcon:d,rightIcon:n,showToggle:s=!1,className:h,id:w,type:g="text",disabled:b,required:l,...c},u)=>{const C=x.useId(),i=w||C,v=`${i}-hint`,p=`${i}-error`,j=[r&&v,a&&p].filter(Boolean).join(" ")||void 0,N=ne({state:o,size:y}),re=S("relative w-full",h),se=s&&g==="password"?"text":g,[f,le]=ae.useState(!1);return e.jsxs("div",{className:re,children:[t&&e.jsxs("label",{htmlFor:i,className:"block text-xs font-semibold uppercase tracking-wider text-[var(--color-muted-foreground)] mb-1.5",children:[t,l&&e.jsx("span",{className:"text-[var(--color-destructive)] ml-1","aria-hidden":"true",children:"*"})]}),e.jsxs("div",{className:"relative",children:[d&&e.jsx("div",{className:"absolute inset-y-0 left-0 flex items-center pl-3 pointer-events-none text-[var(--color-muted-foreground)]",children:d}),e.jsx("input",{ref:u,id:i,type:f?"text":se,className:S(N,d&&"pl-10",(n||s)&&"pr-10",b&&"opacity-50 cursor-not-allowed"),disabled:b,required:l,"aria-describedby":j,"aria-invalid":o==="error",...c}),s&&e.jsx("button",{type:"button",className:"absolute inset-y-0 right-0 flex items-center pr-3 text-[var(--color-muted-foreground)] hover:text-[var(--color-foreground)] transition-colors",onClick:()=>le(!f),"aria-label":f?"Hide password":"Show password",children:f?e.jsxs("svg",{width:"18",height:"18",viewBox:"0 0 24 24",fill:"none",stroke:"currentColor",strokeWidth:"2",strokeLinecap:"round",strokeLinejoin:"round",children:[e.jsx("path",{d:"M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"}),e.jsx("line",{x1:"1",y1:"1",x2:"23",y2:"23"})]}):e.jsxs("svg",{width:"18",height:"18",viewBox:"0 0 24 24",fill:"none",stroke:"currentColor",strokeWidth:"2",strokeLinecap:"round",strokeLinejoin:"round",children:[e.jsx("path",{d:"M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"}),e.jsx("circle",{cx:"12",cy:"12",r:"3"})]})}),n&&!s&&e.jsx("div",{className:"absolute inset-y-0 right-0 flex items-center pr-3 pointer-events-none text-[var(--color-muted-foreground)]",children:n})]}),a&&e.jsx("p",{id:p,className:"mt-1.5 text-xs text-[var(--color-destructive)]",role:"alert",children:a}),r&&!a&&e.jsx("p",{id:v,className:"mt-1.5 text-xs text-[var(--color-muted-foreground)]",children:r})]})});ce.displayName="Input";const Oa=x.forwardRef(({label:t,hint:r,error:a,state:o="default",size:y="md",className:d,id:n,disabled:s,required:h,...w},g)=>{const b=x.useId(),l=n||b,c=`${l}-hint`,u=`${l}-error`,C=[r&&c,a&&u].filter(Boolean).join(" ")||void 0,i=ne({state:o,size:y}),v=S("w-full",d);return e.jsxs("div",{className:v,children:[t&&e.jsxs("label",{htmlFor:l,className:"block text-xs font-semibold uppercase tracking-wider text-[var(--color-muted-foreground)] mb-1.5",children:[t,h&&e.jsx("span",{className:"text-[var(--color-destructive)] ml-1","aria-hidden":"true",children:"*"})]}),e.jsx("textarea",{ref:g,id:l,className:S(i,"resize-y min-h-[80px]",s&&"opacity-50 cursor-not-allowed"),disabled:s,required:h,"aria-describedby":C,"aria-invalid":o==="error",...w}),a&&e.jsx("p",{id:u,className:"mt-1.5 text-xs text-[var(--color-destructive)]",role:"alert",children:a}),r&&!a&&e.jsx("p",{id:c,className:"mt-1.5 text-xs text-[var(--color-muted-foreground)]",children:r})]})});Oa.displayName="Textarea";const Aa=x.forwardRef(({label:t,hint:r,error:a,state:o="default",size:y="md",options:d,placeholder:n,compact:s=!1,align:h="left",searchable:w=!1,multiple:g=!1,className:b,id:l,disabled:c,required:u,...C},i)=>{const v=x.useId(),p=l||v,j=`${p}-hint`,N=`${p}-error`,re=[r&&j,a&&N].filter(Boolean).join(" ")||void 0,se=ne({state:o,size:y}),f=S("w-full",b),[le,te]=ae.useState(!1),oe=ae.useRef(null);ae.useEffect(()=>{function m($a){oe.current&&!oe.current.contains($a.target)&&te(!1)}return document.addEventListener("mousedown",m),()=>document.removeEventListener("mousedown",m)},[]),w&&console.warn("Searchable select not yet implemented, using native select");const Ua=h==="right"?"text-right":"";return e.jsxs("div",{className:f,ref:oe,children:[t&&e.jsxs("label",{htmlFor:p,className:"block text-xs font-semibold uppercase tracking-wider text-[var(--color-muted-foreground)] mb-1.5",children:[t,u&&e.jsx("span",{className:"text-[var(--color-destructive)] ml-1","aria-hidden":"true",children:"*"})]}),e.jsxs("div",{className:"relative",children:[e.jsxs("select",{ref:i,id:p,className:S(se,"appearance-none pr-10",c&&"opacity-50 cursor-not-allowed",s&&"py-1.5 text-xs",Ua),disabled:c,required:u,multiple:g,"aria-describedby":re,"aria-invalid":o==="error",onClick:()=>!c&&te(!le),onBlur:()=>te(!1),...C,children:[n&&e.jsx("option",{value:"",disabled:!0,children:n}),d.map(m=>e.jsx("option",{value:m.value,disabled:m.disabled,children:m.label},m.value))]}),e.jsx("div",{className:"absolute inset-y-0 right-0 flex items-center pr-3 pointer-events-none text-[var(--color-muted-foreground)]",children:e.jsx("svg",{width:"16",height:"16",viewBox:"0 0 24 24",fill:"none",stroke:"currentColor",strokeWidth:"2",strokeLinecap:"round",strokeLinejoin:"round",children:e.jsx("polyline",{points:"6 9 12 15 18 9"})})})]}),a&&e.jsx("p",{id:N,className:"mt-1.5 text-xs text-[var(--color-destructive)]",role:"alert",children:a}),r&&!a&&e.jsx("p",{id:j,className:"mt-1.5 text-xs text-[var(--color-muted-foreground)]",children:r})]})});Aa.displayName="Select";ce.__docgenInfo={description:"",methods:[],displayName:"Input",props:{label:{required:!1,tsType:{name:"string"},description:""},hint:{required:!1,tsType:{name:"string"},description:""},error:{required:!1,tsType:{name:"string"},description:""},state:{required:!1,tsType:{name:"union",raw:"'default' | 'error' | 'success'",elements:[{name:"literal",value:"'default'"},{name:"literal",value:"'error'"},{name:"literal",value:"'success'"}]},description:"",defaultValue:{value:"'default'",computed:!1}},size:{required:!1,tsType:{name:"union",raw:"'sm' | 'md' | 'lg'",elements:[{name:"literal",value:"'sm'"},{name:"literal",value:"'md'"},{name:"literal",value:"'lg'"}]},description:"",defaultValue:{value:"'md'",computed:!1}},leftIcon:{required:!1,tsType:{name:"ReactReactNode",raw:"React.ReactNode"},description:""},rightIcon:{required:!1,tsType:{name:"ReactReactNode",raw:"React.ReactNode"},description:""},showToggle:{required:!1,tsType:{name:"boolean"},description:"",defaultValue:{value:"false",computed:!1}},type:{defaultValue:{value:"'text'",computed:!1},required:!1}},composes:["Omit"]};Oa.__docgenInfo={description:"",methods:[],displayName:"Textarea",props:{label:{required:!1,tsType:{name:"string"},description:""},hint:{required:!1,tsType:{name:"string"},description:""},error:{required:!1,tsType:{name:"string"},description:""},state:{required:!1,tsType:{name:"union",raw:"'default' | 'error' | 'success'",elements:[{name:"literal",value:"'default'"},{name:"literal",value:"'error'"},{name:"literal",value:"'success'"}]},description:"",defaultValue:{value:"'default'",computed:!1}},size:{required:!1,tsType:{name:"union",raw:"'sm' | 'md' | 'lg'",elements:[{name:"literal",value:"'sm'"},{name:"literal",value:"'md'"},{name:"literal",value:"'lg'"}]},description:"",defaultValue:{value:"'md'",computed:!1}}}};Aa.__docgenInfo={description:"",methods:[],displayName:"Select",props:{label:{required:!1,tsType:{name:"string"},description:""},hint:{required:!1,tsType:{name:"string"},description:""},error:{required:!1,tsType:{name:"string"},description:""},state:{required:!1,tsType:{name:"union",raw:"'default' | 'error' | 'success'",elements:[{name:"literal",value:"'default'"},{name:"literal",value:"'error'"},{name:"literal",value:"'success'"}]},description:"",defaultValue:{value:"'default'",computed:!1}},size:{required:!1,tsType:{name:"union",raw:"'sm' | 'md' | 'lg'",elements:[{name:"literal",value:"'sm'"},{name:"literal",value:"'md'"},{name:"literal",value:"'lg'"}]},description:"",defaultValue:{value:"'md'",computed:!1}},options:{required:!0,tsType:{name:"Array",elements:[{name:"SelectOption"}],raw:"SelectOption[]"},description:""},placeholder:{required:!1,tsType:{name:"string"},description:""},compact:{required:!1,tsType:{name:"boolean"},description:"",defaultValue:{value:"false",computed:!1}},align:{required:!1,tsType:{name:"union",raw:"'left' | 'right'",elements:[{name:"literal",value:"'left'"},{name:"literal",value:"'right'"}]},description:"",defaultValue:{value:"'left'",computed:!1}},searchable:{required:!1,tsType:{name:"boolean"},description:"",defaultValue:{value:"false",computed:!1}},multiple:{required:!1,tsType:{name:"boolean"},description:"",defaultValue:{value:"false",computed:!1}}},composes:["Omit"]};const _a={title:"UI/Input",component:ce,parameters:{layout:"centered"},tags:["autodocs"],argTypes:{state:{control:"select",options:["default","error","success"]},size:{control:"select",options:["sm","md","lg"]},disabled:{control:"boolean"},required:{control:"boolean"},showToggle:{control:"boolean"}}},E={args:{placeholder:"Enter text..."}},D={args:{label:"Email Address",placeholder:"you@example.com",type:"email"}},L={args:{label:"Password",type:"password",hint:"Must be at least 8 characters",showToggle:!0}},R={args:{label:"Email",type:"email",placeholder:"you@example.com",state:"error",error:"Invalid email address"}},k={args:{label:"Email",type:"email",placeholder:"you@example.com",state:"success"}},q={args:{label:"Search",placeholder:"Search...",leftIcon:e.jsx(T,{name:"search",width:"18",height:"18"})}},W={args:{label:"Amount",placeholder:"0.00",rightIcon:e.jsx(T,{name:"dollar-sign",width:"18",height:"18"})}},B={args:{label:"Password",type:"password",placeholder:"Enter password",showToggle:!0}},O={args:{disabled:!0,placeholder:"Disabled input"}},A={args:{size:"sm",placeholder:"Small input"}},U={args:{size:"lg",placeholder:"Large input"}},$={args:{label:"Username",placeholder:"Enter username",required:!0}},V={args:{placeholder:"Enter description..."}},z={args:{label:"Description",placeholder:"Enter description..."}},P={args:{label:"Bio",placeholder:"Tell us about yourself",state:"error",error:"Bio is too long (max 500 characters)"}},I=[{value:"usd",label:"USD ($)"},{value:"inr",label:"INR (₹)"},{value:"eur",label:"EUR (€)"}],M={args:{options:I,placeholder:"Select currency"}},_={args:{label:"Currency",options:I,placeholder:"Select currency"}},H={args:{label:"Currency",options:I,placeholder:"Select currency",state:"error",error:"Please select a currency"}},F={args:{compact:!0,options:I,placeholder:"Currency"}},K={args:{multiple:!0,options:[{value:"btc",label:"BTC"},{value:"eth",label:"ETH"},{value:"sol",label:"SOL"},{value:"ada",label:"ADA"}],placeholder:"Select assets"}},G={args:{disabled:!0,options:I,placeholder:"Disabled select"}},J={args:{ariaLabel:"Select option",value:"usd",onChange:()=>{},options:[{value:"usd",label:"USD ($)"},{value:"inr",label:"INR (₹)"},{value:"eur",label:"EUR (€)"}],placeholder:"Select currency"}},Q={args:{ariaLabel:"Compact select",value:"usd",onChange:()=>{},options:[{value:"usd",label:"USD ($)"},{value:"inr",label:"INR (₹)"},{value:"eur",label:"EUR (€)"}],placeholder:"Currency",compact:!0}},X={args:{ariaLabel:"Searchable select",value:"btc",onChange:()=>{},options:[{value:"btc",label:"Bitcoin (BTC)"},{value:"eth",label:"Ethereum (ETH)"},{value:"sol",label:"Solana (SOL)"},{value:"ada",label:"Cardano (ADA)"},{value:"dot",label:"Polkadot (DOT)"},{value:"link",label:"Chainlink (LINK)"}],placeholder:"Search assets...",searchable:!0}},Y={args:{ariaLabel:"Select with icons",value:"btc",onChange:()=>{},options:[{value:"btc",label:"Bitcoin",icon:e.jsx(T,{name:"bitcoin",width:"16",height:"16"})},{value:"eth",label:"Ethereum",icon:e.jsx(T,{name:"ethereum",width:"16",height:"16"})},{value:"sol",label:"Solana",icon:e.jsx(T,{name:"solana",width:"16",height:"16"})}],placeholder:"Select crypto"}},Z={args:{ariaLabel:"Disabled select",value:"usd",onChange:()=>{},options:[{value:"usd",label:"USD ($)"},{value:"inr",label:"INR (₹)"}],placeholder:"Disabled",disabled:!0}},ee={args:{ariaLabel:"Right aligned",value:"usd",onChange:()=>{},options:[{value:"usd",label:"USD ($)"},{value:"inr",label:"INR (₹)"}],placeholder:"Currency",align:"right"}};var ie,de,ue;E.parameters={...E.parameters,docs:{...(ie=E.parameters)==null?void 0:ie.docs,source:{originalSource:`{
  args: {
    placeholder: 'Enter text...'
  }
}`,...(ue=(de=E.parameters)==null?void 0:de.docs)==null?void 0:ue.source}}};var pe,me,he;D.parameters={...D.parameters,docs:{...(pe=D.parameters)==null?void 0:pe.docs,source:{originalSource:`{
  args: {
    label: 'Email Address',
    placeholder: 'you@example.com',
    type: 'email'
  }
}`,...(he=(me=D.parameters)==null?void 0:me.docs)==null?void 0:he.source}}};var ge,be,ve;L.parameters={...L.parameters,docs:{...(ge=L.parameters)==null?void 0:ge.docs,source:{originalSource:`{
  args: {
    label: 'Password',
    type: 'password',
    hint: 'Must be at least 8 characters',
    showToggle: true
  }
}`,...(ve=(be=L.parameters)==null?void 0:be.docs)==null?void 0:ve.source}}};var fe,xe,Se;R.parameters={...R.parameters,docs:{...(fe=R.parameters)==null?void 0:fe.docs,source:{originalSource:`{
  args: {
    label: 'Email',
    type: 'email',
    placeholder: 'you@example.com',
    state: 'error',
    error: 'Invalid email address'
  }
}`,...(Se=(xe=R.parameters)==null?void 0:xe.docs)==null?void 0:Se.source}}};var ye,we,Ce;k.parameters={...k.parameters,docs:{...(ye=k.parameters)==null?void 0:ye.docs,source:{originalSource:`{
  args: {
    label: 'Email',
    type: 'email',
    placeholder: 'you@example.com',
    state: 'success'
  }
}`,...(Ce=(we=k.parameters)==null?void 0:we.docs)==null?void 0:Ce.source}}};var Te,Ie,je;q.parameters={...q.parameters,docs:{...(Te=q.parameters)==null?void 0:Te.docs,source:{originalSource:`{
  args: {
    label: 'Search',
    placeholder: 'Search...',
    leftIcon: <Icon name="search" width="18" height="18" />
  }
}`,...(je=(Ie=q.parameters)==null?void 0:Ie.docs)==null?void 0:je.source}}};var Ne,Ee,De;W.parameters={...W.parameters,docs:{...(Ne=W.parameters)==null?void 0:Ne.docs,source:{originalSource:`{
  args: {
    label: 'Amount',
    placeholder: '0.00',
    rightIcon: <Icon name="dollar-sign" width="18" height="18" />
  }
}`,...(De=(Ee=W.parameters)==null?void 0:Ee.docs)==null?void 0:De.source}}};var Le,Re,ke;B.parameters={...B.parameters,docs:{...(Le=B.parameters)==null?void 0:Le.docs,source:{originalSource:`{
  args: {
    label: 'Password',
    type: 'password',
    placeholder: 'Enter password',
    showToggle: true
  }
}`,...(ke=(Re=B.parameters)==null?void 0:Re.docs)==null?void 0:ke.source}}};var qe,We,Be;O.parameters={...O.parameters,docs:{...(qe=O.parameters)==null?void 0:qe.docs,source:{originalSource:`{
  args: {
    disabled: true,
    placeholder: 'Disabled input'
  }
}`,...(Be=(We=O.parameters)==null?void 0:We.docs)==null?void 0:Be.source}}};var Oe,Ae,Ue;A.parameters={...A.parameters,docs:{...(Oe=A.parameters)==null?void 0:Oe.docs,source:{originalSource:`{
  args: {
    size: 'sm',
    placeholder: 'Small input'
  }
}`,...(Ue=(Ae=A.parameters)==null?void 0:Ae.docs)==null?void 0:Ue.source}}};var $e,Ve,ze;U.parameters={...U.parameters,docs:{...($e=U.parameters)==null?void 0:$e.docs,source:{originalSource:`{
  args: {
    size: 'lg',
    placeholder: 'Large input'
  }
}`,...(ze=(Ve=U.parameters)==null?void 0:Ve.docs)==null?void 0:ze.source}}};var Pe,Me,_e;$.parameters={...$.parameters,docs:{...(Pe=$.parameters)==null?void 0:Pe.docs,source:{originalSource:`{
  args: {
    label: 'Username',
    placeholder: 'Enter username',
    required: true
  }
}`,...(_e=(Me=$.parameters)==null?void 0:Me.docs)==null?void 0:_e.source}}};var He,Fe,Ke;V.parameters={...V.parameters,docs:{...(He=V.parameters)==null?void 0:He.docs,source:{originalSource:`{
  args: {
    placeholder: 'Enter description...'
  }
}`,...(Ke=(Fe=V.parameters)==null?void 0:Fe.docs)==null?void 0:Ke.source}}};var Ge,Je,Qe;z.parameters={...z.parameters,docs:{...(Ge=z.parameters)==null?void 0:Ge.docs,source:{originalSource:`{
  args: {
    label: 'Description',
    placeholder: 'Enter description...'
  }
}`,...(Qe=(Je=z.parameters)==null?void 0:Je.docs)==null?void 0:Qe.source}}};var Xe,Ye,Ze;P.parameters={...P.parameters,docs:{...(Xe=P.parameters)==null?void 0:Xe.docs,source:{originalSource:`{
  args: {
    label: 'Bio',
    placeholder: 'Tell us about yourself',
    state: 'error',
    error: 'Bio is too long (max 500 characters)'
  }
}`,...(Ze=(Ye=P.parameters)==null?void 0:Ye.docs)==null?void 0:Ze.source}}};var ea,aa,ra;M.parameters={...M.parameters,docs:{...(ea=M.parameters)==null?void 0:ea.docs,source:{originalSource:`{
  args: {
    options: selectOption,
    placeholder: 'Select currency'
  }
}`,...(ra=(aa=M.parameters)==null?void 0:aa.docs)==null?void 0:ra.source}}};var sa,la,ta;_.parameters={..._.parameters,docs:{...(sa=_.parameters)==null?void 0:sa.docs,source:{originalSource:`{
  args: {
    label: 'Currency',
    options: selectOption,
    placeholder: 'Select currency'
  }
}`,...(ta=(la=_.parameters)==null?void 0:la.docs)==null?void 0:ta.source}}};var oa,na,ca;H.parameters={...H.parameters,docs:{...(oa=H.parameters)==null?void 0:oa.docs,source:{originalSource:`{
  args: {
    label: 'Currency',
    options: selectOption,
    placeholder: 'Select currency',
    state: 'error',
    error: 'Please select a currency'
  }
}`,...(ca=(na=H.parameters)==null?void 0:na.docs)==null?void 0:ca.source}}};var ia,da,ua;F.parameters={...F.parameters,docs:{...(ia=F.parameters)==null?void 0:ia.docs,source:{originalSource:`{
  args: {
    compact: true,
    options: selectOption,
    placeholder: 'Currency'
  }
}`,...(ua=(da=F.parameters)==null?void 0:da.docs)==null?void 0:ua.source}}};var pa,ma,ha;K.parameters={...K.parameters,docs:{...(pa=K.parameters)==null?void 0:pa.docs,source:{originalSource:`{
  args: {
    multiple: true,
    options: [{
      value: 'btc',
      label: 'BTC'
    }, {
      value: 'eth',
      label: 'ETH'
    }, {
      value: 'sol',
      label: 'SOL'
    }, {
      value: 'ada',
      label: 'ADA'
    }],
    placeholder: 'Select assets'
  }
}`,...(ha=(ma=K.parameters)==null?void 0:ma.docs)==null?void 0:ha.source}}};var ga,ba,va;G.parameters={...G.parameters,docs:{...(ga=G.parameters)==null?void 0:ga.docs,source:{originalSource:`{
  args: {
    disabled: true,
    options: selectOption,
    placeholder: 'Disabled select'
  }
}`,...(va=(ba=G.parameters)==null?void 0:ba.docs)==null?void 0:va.source}}};var fa,xa,Sa;J.parameters={...J.parameters,docs:{...(fa=J.parameters)==null?void 0:fa.docs,source:{originalSource:`{
  args: {
    ariaLabel: 'Select option',
    value: 'usd',
    onChange: () => {},
    options: [{
      value: 'usd',
      label: 'USD ($)'
    }, {
      value: 'inr',
      label: 'INR (₹)'
    }, {
      value: 'eur',
      label: 'EUR (€)'
    }],
    placeholder: 'Select currency'
  }
}`,...(Sa=(xa=J.parameters)==null?void 0:xa.docs)==null?void 0:Sa.source}}};var ya,wa,Ca;Q.parameters={...Q.parameters,docs:{...(ya=Q.parameters)==null?void 0:ya.docs,source:{originalSource:`{
  args: {
    ariaLabel: 'Compact select',
    value: 'usd',
    onChange: () => {},
    options: [{
      value: 'usd',
      label: 'USD ($)'
    }, {
      value: 'inr',
      label: 'INR (₹)'
    }, {
      value: 'eur',
      label: 'EUR (€)'
    }],
    placeholder: 'Currency',
    compact: true
  }
}`,...(Ca=(wa=Q.parameters)==null?void 0:wa.docs)==null?void 0:Ca.source}}};var Ta,Ia,ja;X.parameters={...X.parameters,docs:{...(Ta=X.parameters)==null?void 0:Ta.docs,source:{originalSource:`{
  args: {
    ariaLabel: 'Searchable select',
    value: 'btc',
    onChange: () => {},
    options: [{
      value: 'btc',
      label: 'Bitcoin (BTC)'
    }, {
      value: 'eth',
      label: 'Ethereum (ETH)'
    }, {
      value: 'sol',
      label: 'Solana (SOL)'
    }, {
      value: 'ada',
      label: 'Cardano (ADA)'
    }, {
      value: 'dot',
      label: 'Polkadot (DOT)'
    }, {
      value: 'link',
      label: 'Chainlink (LINK)'
    }],
    placeholder: 'Search assets...',
    searchable: true
  }
}`,...(ja=(Ia=X.parameters)==null?void 0:Ia.docs)==null?void 0:ja.source}}};var Na,Ea,Da;Y.parameters={...Y.parameters,docs:{...(Na=Y.parameters)==null?void 0:Na.docs,source:{originalSource:`{
  args: {
    ariaLabel: 'Select with icons',
    value: 'btc',
    onChange: () => {},
    options: [{
      value: 'btc',
      label: 'Bitcoin',
      icon: <Icon name="bitcoin" width="16" height="16" />
    }, {
      value: 'eth',
      label: 'Ethereum',
      icon: <Icon name="ethereum" width="16" height="16" />
    }, {
      value: 'sol',
      label: 'Solana',
      icon: <Icon name="solana" width="16" height="16" />
    }],
    placeholder: 'Select crypto'
  }
}`,...(Da=(Ea=Y.parameters)==null?void 0:Ea.docs)==null?void 0:Da.source}}};var La,Ra,ka;Z.parameters={...Z.parameters,docs:{...(La=Z.parameters)==null?void 0:La.docs,source:{originalSource:`{
  args: {
    ariaLabel: 'Disabled select',
    value: 'usd',
    onChange: () => {},
    options: [{
      value: 'usd',
      label: 'USD ($)'
    }, {
      value: 'inr',
      label: 'INR (₹)'
    }],
    placeholder: 'Disabled',
    disabled: true
  }
}`,...(ka=(Ra=Z.parameters)==null?void 0:Ra.docs)==null?void 0:ka.source}}};var qa,Wa,Ba;ee.parameters={...ee.parameters,docs:{...(qa=ee.parameters)==null?void 0:qa.docs,source:{originalSource:`{
  args: {
    ariaLabel: 'Right aligned',
    value: 'usd',
    onChange: () => {},
    options: [{
      value: 'usd',
      label: 'USD ($)'
    }, {
      value: 'inr',
      label: 'INR (₹)'
    }],
    placeholder: 'Currency',
    align: 'right'
  }
}`,...(Ba=(Wa=ee.parameters)==null?void 0:Wa.docs)==null?void 0:Ba.source}}};const Ha=["Default","WithLabel","WithHint","WithError","WithSuccess","WithLeftIcon","WithRightIcon","WithToggle","Disabled","Small","Large","Required","TextareaDefault","TextareaWithLabel","TextareaWithError","SelectDefault","SelectWithLabel","SelectWithError","SelectCompact","SelectMultiple","SelectDisabled","CustomSelectDefault","CustomSelectCompact","CustomSelectSearchable","CustomSelectWithIcons","CustomSelectDisabled","CustomSelectRightAlign"];export{Q as CustomSelectCompact,J as CustomSelectDefault,Z as CustomSelectDisabled,ee as CustomSelectRightAlign,X as CustomSelectSearchable,Y as CustomSelectWithIcons,E as Default,O as Disabled,U as Large,$ as Required,F as SelectCompact,M as SelectDefault,G as SelectDisabled,K as SelectMultiple,H as SelectWithError,_ as SelectWithLabel,A as Small,V as TextareaDefault,P as TextareaWithError,z as TextareaWithLabel,R as WithError,L as WithHint,D as WithLabel,q as WithLeftIcon,W as WithRightIcon,k as WithSuccess,B as WithToggle,Ha as __namedExportsOrder,_a as default};
