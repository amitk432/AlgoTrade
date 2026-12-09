import{j as o}from"./jsx-runtime-DFAAy_2V.js";import{D as g}from"./Badge-Dubelt7p.js";import{I as r}from"./Icon-C1K33pet.js";import"./index-Bc2G9s8g.js";import"./cn-DBnS99M3.js";const x={title:"UI/DropdownMenu",component:g,parameters:{layout:"centered"},tags:["autodocs"]},c=[{label:"Profile",onClick:()=>alert("Profile clicked"),icon:o.jsx(r,{name:"user",width:"16",height:"16"})},{label:"Settings",onClick:()=>alert("Settings clicked"),icon:o.jsx(r,{name:"settings",width:"16",height:"16"})},{label:"Help",onClick:()=>alert("Help clicked"),icon:o.jsx(r,{name:"help",width:"16",height:"16"})},{divider:!0},{label:"Sign out",onClick:()=>alert("Sign out clicked"),icon:o.jsx(r,{name:"logout",width:"16",height:"16"}),danger:!0}],e={args:{trigger:o.jsx("button",{className:"p-2 rounded-lg text-[var(--color-muted-foreground)] hover:text-[var(--color-foreground)] hover:bg-[var(--color-muted)] transition-colors",children:o.jsx(r,{name:"menu",width:"20",height:"20"})}),items:c}},t={args:{trigger:o.jsx("button",{className:"p-2 rounded-lg text-[var(--color-muted-foreground)] hover:text-[var(--color-foreground)] hover:bg-[var(--color-muted)] transition-colors",children:o.jsx(r,{name:"more-horizontal",width:"20",height:"20"})}),items:c,align:"right"}};var n,a,i;e.parameters={...e.parameters,docs:{...(n=e.parameters)==null?void 0:n.docs,source:{originalSource:`{
  args: {
    trigger: <button className="p-2 rounded-lg text-[var(--color-muted-foreground)] hover:text-[var(--color-foreground)] hover:bg-[var(--color-muted)] transition-colors"><Icon name="menu" width="20" height="20" /></button>,
    items: dropdownItems
  }
}`,...(i=(a=e.parameters)==null?void 0:a.docs)==null?void 0:i.source}}};var s,l,d;t.parameters={...t.parameters,docs:{...(s=t.parameters)==null?void 0:s.docs,source:{originalSource:`{
  args: {
    trigger: <button className="p-2 rounded-lg text-[var(--color-muted-foreground)] hover:text-[var(--color-foreground)] hover:bg-[var(--color-muted)] transition-colors"><Icon name="more-horizontal" width="20" height="20" /></button>,
    items: dropdownItems,
    align: 'right'
  }
}`,...(d=(l=t.parameters)==null?void 0:l.docs)==null?void 0:d.source}}};const w=["DropdownDefault","DropdownRightAlign"];export{e as DropdownDefault,t as DropdownRightAlign,w as __namedExportsOrder,x as default};
