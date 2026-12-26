import assert from 'node:assert/strict';
import { calculateTransformerQuote } from '../supabase/functions/_shared/calculator-engine.js';
const core={id:'c',model_code:'x',warehouse_item_id:'c',unit:'عدد',current_cost_rial:100,current_sale_rial:200,available_qty:1e6,assembly_time_seconds:90};
const bobbin={id:'b',core_id:'c',pins_left:5,pins_right:5,window_width_mm:20,window_height_mm:20,mean_turn_length_mm:30,warehouse_item_id:'b',unit:'عدد',current_cost_rial:50,current_sale_rial:70,available_qty:1e6};
const wires=[{id:'w',diameter_mm:0.2,warehouse_item_id:'w',unit:'گرم',current_cost_rial:10,current_sale_rial:20,available_qty:1e6}];
const windings=[{name:'a',start_pin:1,end_pin:2,turns:100,wire_id:'w',strands:1},{name:'b',start_pin:3,end_pin:4,turns:20,wire_id:'w',strands:2}];
const tape={warehouse_item_id:'t',unit:'متر',current_cost_rial:100,current_sale_rial:300,available_qty:1e6};
const settings={winding_speed_turns_per_minute:120,setup_minutes_per_winding:0,copper_price_per_g_rial:9999,labor_hour_rial:60000,price_rounding_rial:1};
const quote=(patch={})=>calculateTransformerQuote({core,bobbin,wires,windings,tape,settings,orderType:'sample',quantity:10,...patch});
const r=quote(); assert.equal(r.valid,true,JSON.stringify(r.errors));
assert.equal(r.pricing.core_cost_rial,200); assert.equal(r.pricing.bobbin_cost_rial,70);
assert.equal(r.pricing.machine_minutes,1); assert.equal(r.pricing.setup_minutes,1); assert.equal(r.pricing.assembly_minutes,0.5); assert.equal(r.pricing.labor_minutes,2.5); assert.equal(r.pricing.labor_cost_rial,2500);
assert.equal(r.pricing.wire_cost_lines[0].unit_cost_rial_per_g,20); assert.equal(r.pricing.tape_item_price_rial,300);
const r2=quote({quantity:1}); assert.equal(r2.pricing.labor_cost_rial,r.pricing.labor_cost_rial);
const r3=quote({core:{...core,current_sale_rial:0}}); assert.equal(r3.valid,false); assert.ok(r3.errors.some(x=>x.code==='CORE_PRICE_MISSING'));
const r4=quote({wires:[{...wires[0],current_sale_rial:25}]}); assert.equal(r4.pricing.wire_cost_lines[0].unit_cost_rial_per_g,25);
console.log('CALCULATOR_SALE_TIME_OK');
const roll=quote({tape:{...tape,unit:'عدد',current_sale_rial:19800,available_qty:1}});
const need=roll.requirements.find(x=>x.component_role==='tape');
assert.equal(need.unit,'عدد');
assert.ok(need.quantity_total >= roll.pricing.tape_length_per_unit_m * 10 / 66);
assert.ok(need.quantity_total < 1);
assert.equal(roll.inventorySnapshot.find(x=>x.component_role==='tape').sufficient,true);

assert.ok(quote({settings:{...settings,labor_hour_rial:0}}).errors.some(x=>x.code==='LABOR_RATE_MISSING'));
assert.ok(quote({settings:{...settings,winding_speed_turns_per_minute:0}}).errors.some(x=>x.code==='WINDING_SPEED_MISSING'));

assert.ok(quote({tape:{...tape,warehouse_item_id:'w',unit:'گرم'}}).errors.some(x=>x.code==='WAREHOUSE_ITEM_ROLE_CONFLICT'));

const wrongRoll=quote({tape:{...tape,unit:'عدد'},settings:{...settings,mylar_tape_roll_length_m:0}}); assert.ok(wrongRoll.errors.some(x=>x.code==='TAPE_ROLL_LENGTH_INVALID'));
const fifty=quote({tape:{...tape,unit:'عدد'},settings:{...settings,mylar_tape_roll_length_m:50}}); assert.equal(fifty.pricing.tape_roll_length_m,50);
