import{j as o}from"./jsx-runtime-DFAAy_2V.js";import{T as f}from"./Badge-Dubelt7p.js";import{I as l}from"./Icon-C1K33pet.js";import"./index-Bc2G9s8g.js";import"./cn-DBnS99M3.js";const P={title:"UI/Tabs",component:f,parameters:{layout:"centered"},tags:["autodocs"],argTypes:{variant:{control:"select",options:["default","segmented","pills"]}}},r=[{value:"tab1",label:"Tab 1",icon:o.jsx(l,{name:"home",width:"16",height:"16"})},{value:"tab2",label:"Tab 2",icon:o.jsx(l,{name:"settings",width:"16",height:"16"})},{value:"tab3",label:"Tab 3",icon:o.jsx(l,{name:"user",width:"16",height:"16"}),disabled:!0}],e={args:{tabs:r,value:"tab1",onChange:a=>console.log("Tab changed:",a)}},n={args:{tabs:r,value:"tab1",onChange:a=>console.log("Tab changed:",a),variant:"segmented"}},s={args:{tabs:r,value:"tab1",onChange:a=>console.log("Tab changed:",a),variant:"pills"}},t={args:{tabs:[{value:"all",label:"All",count:42},{value:"active",label:"Active",count:15},{value:"pending",label:"Pending",count:8},{value:"closed",label:"Closed",count:17}],value:"all",onChange:a=>console.log("Tab changed:",a)}};var c,b,g;e.parameters={...e.parameters,docs:{...(c=e.parameters)==null?void 0:c.docs,source:{originalSource:`{
  args: {
    tabs: tabItems,
    value: 'tab1',
    onChange: v => console.log('Tab changed:', v)
  }
}`,...(g=(b=e.parameters)==null?void 0:b.docs)==null?void 0:g.source}}};var u,i,d;n.parameters={...n.parameters,docs:{...(u=n.parameters)==null?void 0:u.docs,source:{originalSource:`{
  args: {
    tabs: tabItems,
    value: 'tab1',
    onChange: v => console.log('Tab changed:', v),
    variant: 'segmented'
  }
}`,...(d=(i=n.parameters)==null?void 0:i.docs)==null?void 0:d.source}}};var m,v,p;s.parameters={...s.parameters,docs:{...(m=s.parameters)==null?void 0:m.docs,source:{originalSource:`{
  args: {
    tabs: tabItems,
    value: 'tab1',
    onChange: v => console.log('Tab changed:', v),
    variant: 'pills'
  }
}`,...(p=(v=s.parameters)==null?void 0:v.docs)==null?void 0:p.source}}};var h,T,C;t.parameters={...t.parameters,docs:{...(h=t.parameters)==null?void 0:h.docs,source:{originalSource:`{
  args: {
    tabs: [{
      value: 'all',
      label: 'All',
      count: 42
    }, {
      value: 'active',
      label: 'Active',
      count: 15
    }, {
      value: 'pending',
      label: 'Pending',
      count: 8
    }, {
      value: 'closed',
      label: 'Closed',
      count: 17
    }],
    value: 'all',
    onChange: v => console.log('Tab changed:', v)
  }
}`,...(C=(T=t.parameters)==null?void 0:T.docs)==null?void 0:C.source}}};const w=["TabsDefault","TabsSegmented","TabsPills","TabsWithCounts"];export{e as TabsDefault,s as TabsPills,n as TabsSegmented,t as TabsWithCounts,w as __namedExportsOrder,P as default};
