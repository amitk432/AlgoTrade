import{j as e}from"./jsx-runtime-DFAAy_2V.js";import{r as n}from"./index-Bc2G9s8g.js";import{a as $e,c as s}from"./cn-DBnS99M3.js";import{B as b}from"./Button-DqopIsiy.js";const S=n.forwardRef(({variant:a="default",padding:r="md",className:t,children:ye,...we},Se)=>{const Ie=$e({variant:a}),Te={none:"",sm:"p-3",md:"p-5",lg:"p-6"};return e.jsx("div",{ref:Se,className:s(Ie,Te[r],t),...we,children:ye})});S.displayName="Card";const I=n.forwardRef(({className:a,...r},t)=>e.jsx("div",{ref:t,className:s("mb-4",a),...r}));I.displayName="CardHeader";const T=n.forwardRef(({className:a,...r},t)=>e.jsx("h3",{ref:t,className:s("text-lg font-semibold text-[var(--color-foreground)]",a),...r}));T.displayName="CardTitle";const $=n.forwardRef(({className:a,...r},t)=>e.jsx("p",{ref:t,className:s("text-sm text-[var(--color-muted-foreground)] mt-1",a),...r}));$.displayName="CardDescription";const y=n.forwardRef(({className:a,...r},t)=>e.jsx("div",{ref:t,className:s("",a),...r}));y.displayName="CardContent";const w=n.forwardRef(({className:a,...r},t)=>e.jsx("div",{ref:t,className:s("flex items-center justify-end gap-3 mt-4 pt-4 border-t border-[var(--color-border)]",a),...r}));w.displayName="CardFooter";S.__docgenInfo={description:"",methods:[],displayName:"Card",props:{variant:{required:!1,tsType:{name:"union",raw:"'default' | 'compact' | 'chart' | 'interactive' | 'kpi'",elements:[{name:"literal",value:"'default'"},{name:"literal",value:"'compact'"},{name:"literal",value:"'chart'"},{name:"literal",value:"'interactive'"},{name:"literal",value:"'kpi'"}]},description:"",defaultValue:{value:"'default'",computed:!1}},padding:{required:!1,tsType:{name:"union",raw:"'none' | 'sm' | 'md' | 'lg'",elements:[{name:"literal",value:"'none'"},{name:"literal",value:"'sm'"},{name:"literal",value:"'md'"},{name:"literal",value:"'lg'"}]},description:"",defaultValue:{value:"'md'",computed:!1}}}};I.__docgenInfo={description:"",methods:[],displayName:"CardHeader"};T.__docgenInfo={description:"",methods:[],displayName:"CardTitle"};$.__docgenInfo={description:"",methods:[],displayName:"CardDescription"};y.__docgenInfo={description:"",methods:[],displayName:"CardContent"};w.__docgenInfo={description:"",methods:[],displayName:"CardFooter"};const Fe={title:"UI/Card",component:S,parameters:{layout:"centered"},tags:["autodocs"],argTypes:{variant:{control:"select",options:["default","compact","chart","interactive","kpi"]},padding:{control:"select",options:["none","sm","md","lg"]}}},o={args:{children:e.jsxs("div",{children:[e.jsx("h3",{className:"text-lg font-semibold",children:"Card Title"}),e.jsx("p",{className:"text-sm text-[var(--color-muted-foreground)] mt-2",children:"This is a default card with some content."})]})}},d={args:{variant:"compact",children:e.jsxs("div",{children:[e.jsx("h4",{className:"font-semibold",children:"Compact Card"}),e.jsx("p",{className:"text-sm text-[var(--color-muted-foreground)] mt-1",children:"Compact padding for dense layouts."})]})}},i={args:{variant:"interactive",onClick:()=>alert("Card clicked!"),children:e.jsxs("div",{children:[e.jsx("h4",{className:"font-semibold",children:"Interactive Card"}),e.jsx("p",{className:"text-sm text-[var(--color-muted-foreground)] mt-1",children:"Hover to see the shadow effect."})]})}},c={args:{variant:"chart",children:e.jsx("div",{style:{height:200},children:e.jsx("div",{className:"flex items-center justify-center h-full text-[var(--color-muted-foreground)]",children:"Chart placeholder"})})}},l={args:{variant:"kpi",children:e.jsxs("div",{children:[e.jsx("h4",{className:"font-semibold",children:"Total Balance"}),e.jsx("p",{className:"text-2xl font-bold tabular-nums mt-1",children:"$12,345.67"}),e.jsx("p",{className:"text-sm text-[var(--color-muted-foreground)] mt-1",children:"+$1,234.56 (11.2%)"})]})}},m={args:{children:e.jsxs(e.Fragment,{children:[e.jsxs(I,{children:[e.jsx(T,{children:"Card with Header"}),e.jsx($,{children:"This card has a header with title and description"})]}),e.jsx(y,{children:e.jsx("p",{children:"Card content goes here..."})}),e.jsxs(w,{children:[e.jsx(b,{variant:"primary",children:"Action"}),e.jsx(b,{variant:"secondary",children:"Cancel"})]})]})}},p={args:{children:e.jsxs(e.Fragment,{children:[e.jsx(y,{children:e.jsx("p",{children:"Are you sure you want to delete this item?"})}),e.jsxs(w,{children:[e.jsx(b,{variant:"secondary",children:"Cancel"}),e.jsx(b,{variant:"danger",children:"Delete"})]})]})}},u={args:{variant:"default",padding:"none",children:e.jsx("div",{style:{height:100,background:"var(--color-muted)",display:"flex",alignItems:"center",justifyContent:"center"},children:"Full bleed content"})}},v={args:{label:"Total Balance",value:"$12,345.67",sub:"Available $8,234.12 · Margin $2,100.00"}},g={args:{label:"Unrealized P&L",value:"+$234.56",variant:"positive",trend:{value:"+12.5%",direction:"up"}}},h={args:{label:"Drawdown",value:"-$1,200.00",variant:"negative",trend:{value:"-5.2%",direction:"down"}}},f={args:{label:"Win Rate",value:"68.4%",variant:"positive",trend:{value:"+2.1%",direction:"up"}}},x={args:{label:"Total Balance",value:"—",loading:!0}},C={args:{label:"Net P&L",value:"+$1,234.56",prefix:"$",variant:"positive",trend:{value:"+12.5%",direction:"up"}}},N={args:{label:"Drawdown",value:"-$1,200.00",prefix:"$",variant:"negative",trend:{value:"-5.2%",direction:"down"}}},j={args:{label:"Margin Usage",value:"85%",variant:"warning",trend:{value:"+5%",direction:"up"}}};var P,B,D;o.parameters={...o.parameters,docs:{...(P=o.parameters)==null?void 0:P.docs,source:{originalSource:`{
  args: {
    children: <div>
        <h3 className="text-lg font-semibold">Card Title</h3>
        <p className="text-sm text-[var(--color-muted-foreground)] mt-2">
          This is a default card with some content.
        </p>
      </div>
  }
}`,...(D=(B=o.parameters)==null?void 0:B.docs)==null?void 0:D.source}}};var _,F,k;d.parameters={...d.parameters,docs:{...(_=d.parameters)==null?void 0:_.docs,source:{originalSource:`{
  args: {
    variant: 'compact',
    children: <div>
        <h4 className="font-semibold">Compact Card</h4>
        <p className="text-sm text-[var(--color-muted-foreground)] mt-1">
          Compact padding for dense layouts.
        </p>
      </div>
  }
}`,...(k=(F=d.parameters)==null?void 0:F.docs)==null?void 0:k.source}}};var H,K,W;i.parameters={...i.parameters,docs:{...(H=i.parameters)==null?void 0:H.docs,source:{originalSource:`{
  args: {
    variant: 'interactive',
    onClick: () => alert('Card clicked!'),
    children: <div>
        <h4 className="font-semibold">Interactive Card</h4>
        <p className="text-sm text-[var(--color-muted-foreground)] mt-1">
          Hover to see the shadow effect.
        </p>
      </div>
  }
}`,...(W=(K=i.parameters)==null?void 0:K.docs)==null?void 0:W.source}}};var R,A,L;c.parameters={...c.parameters,docs:{...(R=c.parameters)==null?void 0:R.docs,source:{originalSource:`{
  args: {
    variant: 'chart',
    children: <div style={{
      height: 200
    }}>
        <div className="flex items-center justify-center h-full text-[var(--color-muted-foreground)]">
          Chart placeholder
        </div>
      </div>
  }
}`,...(L=(A=c.parameters)==null?void 0:A.docs)==null?void 0:L.source}}};var U,M,E;l.parameters={...l.parameters,docs:{...(U=l.parameters)==null?void 0:U.docs,source:{originalSource:`{
  args: {
    variant: 'kpi',
    children: <div>
        <h4 className="font-semibold">Total Balance</h4>
        <p className="text-2xl font-bold tabular-nums mt-1">$12,345.67</p>
        <p className="text-sm text-[var(--color-muted-foreground)] mt-1">
          +$1,234.56 (11.2%)
        </p>
      </div>
  }
}`,...(E=(M=l.parameters)==null?void 0:M.docs)==null?void 0:E.source}}};var V,q,z;m.parameters={...m.parameters,docs:{...(V=m.parameters)==null?void 0:V.docs,source:{originalSource:`{
  args: {
    children: <>
        <CardHeader>
          <CardTitle>Card with Header</CardTitle>
          <CardDescription>This card has a header with title and description</CardDescription>
        </CardHeader>
        <CardContent>
          <p>Card content goes here...</p>
        </CardContent>
        <CardFooter>
          <Button variant="primary">Action</Button>
          <Button variant="secondary">Cancel</Button>
        </CardFooter>
      </>
  }
}`,...(z=(q=m.parameters)==null?void 0:q.docs)==null?void 0:z.source}}};var O,G,J;p.parameters={...p.parameters,docs:{...(O=p.parameters)==null?void 0:O.docs,source:{originalSource:`{
  args: {
    children: <>
        <CardContent>
          <p>Are you sure you want to delete this item?</p>
        </CardContent>
        <CardFooter>
          <Button variant="secondary">Cancel</Button>
          <Button variant="danger">Delete</Button>
        </CardFooter>
      </>
  }
}`,...(J=(G=p.parameters)==null?void 0:G.docs)==null?void 0:J.source}}};var Q,X,Y;u.parameters={...u.parameters,docs:{...(Q=u.parameters)==null?void 0:Q.docs,source:{originalSource:`{
  args: {
    variant: 'default',
    padding: 'none',
    children: <div style={{
      height: 100,
      background: 'var(--color-muted)',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center'
    }}>
        Full bleed content
      </div>
  }
}`,...(Y=(X=u.parameters)==null?void 0:X.docs)==null?void 0:Y.source}}};var Z,ee,ae;v.parameters={...v.parameters,docs:{...(Z=v.parameters)==null?void 0:Z.docs,source:{originalSource:`{
  args: {
    label: 'Total Balance',
    value: '$12,345.67',
    sub: 'Available $8,234.12 · Margin $2,100.00'
  }
}`,...(ae=(ee=v.parameters)==null?void 0:ee.docs)==null?void 0:ae.source}}};var re,te,ne;g.parameters={...g.parameters,docs:{...(re=g.parameters)==null?void 0:re.docs,source:{originalSource:`{
  args: {
    label: 'Unrealized P&L',
    value: '+$234.56',
    variant: 'positive',
    trend: {
      value: '+12.5%',
      direction: 'up'
    }
  }
}`,...(ne=(te=g.parameters)==null?void 0:te.docs)==null?void 0:ne.source}}};var se,oe,de;h.parameters={...h.parameters,docs:{...(se=h.parameters)==null?void 0:se.docs,source:{originalSource:`{
  args: {
    label: 'Drawdown',
    value: '-$1,200.00',
    variant: 'negative',
    trend: {
      value: '-5.2%',
      direction: 'down'
    }
  }
}`,...(de=(oe=h.parameters)==null?void 0:oe.docs)==null?void 0:de.source}}};var ie,ce,le;f.parameters={...f.parameters,docs:{...(ie=f.parameters)==null?void 0:ie.docs,source:{originalSource:`{
  args: {
    label: 'Win Rate',
    value: '68.4%',
    variant: 'positive',
    trend: {
      value: '+2.1%',
      direction: 'up'
    }
  }
}`,...(le=(ce=f.parameters)==null?void 0:ce.docs)==null?void 0:le.source}}};var me,pe,ue;x.parameters={...x.parameters,docs:{...(me=x.parameters)==null?void 0:me.docs,source:{originalSource:`{
  args: {
    label: 'Total Balance',
    value: '—',
    loading: true
  }
}`,...(ue=(pe=x.parameters)==null?void 0:pe.docs)==null?void 0:ue.source}}};var ve,ge,he;C.parameters={...C.parameters,docs:{...(ve=C.parameters)==null?void 0:ve.docs,source:{originalSource:`{
  args: {
    label: 'Net P&L',
    value: '+$1,234.56',
    prefix: '$',
    variant: 'positive',
    trend: {
      value: '+12.5%',
      direction: 'up'
    }
  }
}`,...(he=(ge=C.parameters)==null?void 0:ge.docs)==null?void 0:he.source}}};var fe,xe,Ce;N.parameters={...N.parameters,docs:{...(fe=N.parameters)==null?void 0:fe.docs,source:{originalSource:`{
  args: {
    label: 'Drawdown',
    value: '-$1,200.00',
    prefix: '$',
    variant: 'negative',
    trend: {
      value: '-5.2%',
      direction: 'down'
    }
  }
}`,...(Ce=(xe=N.parameters)==null?void 0:xe.docs)==null?void 0:Ce.source}}};var Ne,je,be;j.parameters={...j.parameters,docs:{...(Ne=j.parameters)==null?void 0:Ne.docs,source:{originalSource:`{
  args: {
    label: 'Margin Usage',
    value: '85%',
    variant: 'warning',
    trend: {
      value: '+5%',
      direction: 'up'
    }
  }
}`,...(be=(je=j.parameters)==null?void 0:je.docs)==null?void 0:be.source}}};const ke=["Default","Compact","Interactive","Chart","KPI","WithHeader","WithFooter","NoPadding","StatDefault","StatPositive","StatNegative","StatWithTrend","KPILoading","KPIPositive","KPINegative","KPIWarning"];export{c as Chart,d as Compact,o as Default,i as Interactive,l as KPI,x as KPILoading,N as KPINegative,C as KPIPositive,j as KPIWarning,u as NoPadding,v as StatDefault,h as StatNegative,g as StatPositive,f as StatWithTrend,p as WithFooter,m as WithHeader,ke as __namedExportsOrder,Fe as default};
