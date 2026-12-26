import React, { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabaseClient';
import OrderAnalyticsPreview from './OrderAnalyticsPreview';

export default function OrderAnalyticsPage() {
  const [state,setState]=useState({loading:true,error:null,data:null});
  const [version,setVersion]=useState(0);
  useEffect(()=>{
    let active=true;
    setState({loading:true,error:null,data:null});
    supabase.rpc('fn_order_analysis_history').then(({data,error})=>{
      if (!active) return;
      if (error || !data || typeof data.coverage_verified !== 'boolean' || !Array.isArray(data.orders)) {
        setState({loading:false,error:error || new Error('Invalid history response'),data:null}); return;
      }
      setState({loading:false,error:null,data});
    }).catch((error)=>{if(active)setState({loading:false,error,data:null});});
    return ()=>{active=false;};
  },[version]);
  return <><button type="button" onClick={()=>setVersion((v)=>v+1)}>به‌روزرسانی تحلیل</button><OrderAnalyticsPreview
    orders={state.data?.orders || []} isLoading={state.loading} error={state.error}
    coverageVerified={state.data?.coverage_verified === true} limitHit={state.data?.limit_hit === true}/></>;
}
