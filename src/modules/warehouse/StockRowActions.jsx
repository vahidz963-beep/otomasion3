import {useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {MoreVertical} from 'lucide-react';

// The menu is rendered outside the scroll container so it cannot be clipped by the table.
export default function StockRowActions({item,busy,onIn,onOut,onOpenKardex,onStocktake,onEdit,onDeactivate}) {
 const [position,setPosition]=useState(null);
 const trigger=useRef(null),menu=useRef(null);
 useEffect(()=>{
  if(!position)return undefined;
  const outside=e=>{if(!trigger.current?.contains(e.target)&&!menu.current?.contains(e.target))setPosition(null)};
  const scroll=e=>{if(!menu.current?.contains(e.target))setPosition(null)};
  const key=e=>{if(e.key==='Escape'){setPosition(null);trigger.current?.focus()}};
  const resize=()=>setPosition(null);
  document.addEventListener('pointerdown',outside);document.addEventListener('scroll',scroll,true);document.addEventListener('keydown',key);window.addEventListener('resize',resize);
  return()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('scroll',scroll,true);document.removeEventListener('keydown',key);window.removeEventListener('resize',resize)};
 },[position]);
 function toggle(){
  if(position){setPosition(null);return}
  const r=trigger.current.getBoundingClientRect(),width=Math.min(190,Math.max(0,window.innerWidth-16)),height=Math.min(205,Math.max(0,window.innerHeight-16));
  const left=Math.max(8,Math.min(r.right-width,window.innerWidth-width-8));
  const top=Math.max(8,Math.min(r.bottom+6+height<=window.innerHeight-8?r.bottom+6:r.top-height-6,window.innerHeight-height-8));
  setPosition({left,top,width,maxHeight:height});
 }
 function action(fn){setPosition(null);fn(item)}
 const itemLabel=item.item_name_fa||item.item_code||'کالا';
 return <>
  <button type="button" className="plus" disabled={busy} aria-label={`ورود ${itemLabel}`} title="ورود کالا" onClick={()=>onIn(item)}>＋</button>
  <button type="button" className="minus" disabled={busy} aria-label={`خروج ${itemLabel}`} title="خروج کالا" onClick={()=>onOut(item)}>−</button>
  <span className="stock-menu-wrap"><button type="button" ref={trigger} className="more" disabled={busy} aria-label={`عملیات ${itemLabel}`} aria-haspopup="menu" aria-expanded={Boolean(position)} title="عملیات کالا" onClick={toggle}><MoreVertical size={16}/></button></span>
  {position&&createPortal(<div ref={menu} role="menu" dir="rtl" className="stock-popover stock-popover-fixed" style={position}>
   <button type="button" role="menuitem" onClick={()=>action(onOpenKardex)}>مشاهده کاردکس</button>
   <button type="button" role="menuitem" onClick={()=>action(onStocktake)}>انبارگردانی سریع</button>
   <button type="button" role="menuitem" onClick={()=>action(onEdit)}>ویرایش</button>
   <button type="button" role="menuitem" className="danger" onClick={()=>action(onDeactivate)}>حذف/غیرفعال</button>
  </div>,document.body)}
 </>;
}
