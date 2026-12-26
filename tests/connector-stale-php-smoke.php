<?php
define('ABSPATH','/tmp/');
function add_action(...$a){} function add_filter(...$a){} function add_shortcode(...$a){}
function get_option($key,$default=false){return $default;} function wp_parse_args($a,$b){return array_merge($b,(array)$a);}
function apply_filters($name,$value){return $value;} function get_transient($k){return $GLOBALS['cache'][$k]??false;}
function is_wp_error($x){return $x instanceof WP_Error;} class WP_Error{function __construct(...$a){}}
class MockResponse {public $data;public $headers=[];function __construct($d){$this->data=$d;} function header($k,$v){$this->headers[$k]=$v;} function get_data(){return $this->data;}}
function rest_ensure_response($d){return new MockResponse($d);}
require __DIR__.'/../wordpress/aryaman-calculator-connector/aryaman-calculator-connector.php';
$GLOBALS['cache']=['aryaman_catalog_stale_v1.9.16'=>['data'=>['catalog'=>['cores'=>[['id'=>'old']]]],'at'=>1234]];
$r=(new Aryaman_Calculator_Connector())->catalog_route();
if(!($r instanceof MockResponse) || empty($r->data['catalog_stale']) || ($r->headers['Cache-Control']??'')!=='no-store') {fwrite(STDERR,"stale fallback failed\n");exit(1);}
unset($GLOBALS['cache']['aryaman_catalog_stale_v1.9.16']);
if(!((new Aryaman_Calculator_Connector())->catalog_route() instanceof WP_Error)) {fwrite(STDERR,"missing fallback must return error\n");exit(1);}
echo "CONNECTOR_STALE_FALLBACK_OK\n";
