<?php
/** Recebimento Drilling — v3.78.1: rotas wa_docs_* (NF/CT-e/boleto do ZIP do WhatsApp). Incluído por api.php depois do portão de permissões. */
if (!defined('DATA_DIR')) { http_response_code(403); exit; }
require_once __DIR__ . '/whatsapp_import_lib.php';
require_once __DIR__ . '/whatsapp_docs_lib.php';
$wadUser = (function_exists('rd_login_info') && is_array(rd_login_info())) ? (string)rd_login_info()['username'] : 'operador-local';
$wadBase = DATA_DIR . '/imports';
if (!is_dir($wadBase)) @mkdir($wadBase, 0750, true);

function wad_limpar(string $base): void {
    foreach (glob($base . '/wad_*', GLOB_ONLYDIR) ?: [] as $d) if (@filemtime($d) < time() - 3600) { foreach (glob($d . '/*') ?: [] as $f) @unlink($f); @rmdir($d); }
}
function wad_apagar(string $d): void { foreach (glob($d . '/*') ?: [] as $f) @unlink($f); @rmdir($d); }

try {
if ($action === 'wa_docs_boletos') respond(['ok' => true, 'boletos' => wad_lista_boletos()]);

if ($action === 'wa_docs_analisar') {
    $origin = $_SERVER['HTTP_ORIGIN'] ?? ''; $https = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') ? 'https' : 'http';
    if (!$origin || !hash_equals($https . '://' . ($_SERVER['HTTP_HOST'] ?? '') . '', $origin)) respond(['ok' => false, 'error' => 'A importação deve ser iniciada no próprio sistema.'], 403);
    require_once __DIR__ . '/upload_lib.php';
    @set_time_limit(900); @ini_set('memory_limit', '768M');
    $id = (string)($_POST['upload_id'] ?? ''); $up = rd_up_arquivo($id);
    if (!$up || $up['ext'] !== 'zip') respond(['ok' => false, 'error' => 'Envie o ZIP da conversa do WhatsApp.'], 422);
    wad_limpar($wadBase);
    try { $a = wad_analisar($up['path'], $wadBase); } finally { rd_up_apagar($id); }
    $tok = bin2hex(random_bytes(20)); $dir = $wadBase . '/wad_' . $tok; @mkdir($dir, 0750, true);
    $lista = [];
    foreach ($a['docs'] as $d) {
        if ($d['tipo'] !== 'sem_texto' && $d['tipo'] !== 'outro') file_put_contents($dir . '/' . $d['id'] . '.bin', $d['_bin']);
        unset($d['_bin']); $lista[] = $d;
    }
    file_put_contents($dir . '/docs.json', json_encode($lista, JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE));
    $bol = wad_boletos_read()['boletos']; $nfIds = nfm_read()['emails'];
    foreach ($lista as &$d) {
        $d['repetido'] = false;
        if ($d['tipo'] === 'boleto' && $d['boleto']) $d['repetido'] = isset($bol['BOL-' . substr(sha1($d['boleto']['linha']), 0, 12)]);
        if (in_array($d['tipo'], ['nfe', 'cte_xml'], true)) { $bin = (string)@file_get_contents($dir . '/' . $d['id'] . '.bin'); $d['repetido'] = isset($nfIds['M' . substr(sha1('wa-' . sha1($bin) . '@whatsapp.local'), 0, 16)]); }
    } unset($d);
    respond(['ok' => true, 'token' => $tok, 'docs' => $lista, 'contagem' => $a['contagem'], 'duplicados' => $a['duplicados'], 'arquivos' => $a['arquivos'], 'gemini_ativo' => function_exists('wa_gemini_disponivel') ? wa_gemini_disponivel() : false]);
}

if ($action === 'wa_docs_confirmar') {
    $p = json_decode(file_get_contents('php://input'), true) ?: [];
    $tok = (string)($p['token'] ?? ''); if (!preg_match('/^[0-9a-f]{40}$/', $tok)) respond(['ok' => false, 'error' => 'Prévia inválida.'], 422);
    $dir = $wadBase . '/wad_' . $tok; $f = $dir . '/docs.json';
    if (!is_file($f) || filemtime($f) < time() - 1800) respond(['ok' => false, 'error' => 'Prévia expirada (30 minutos). Envie o ZIP novamente.'], 410);
    $docs = json_decode((string)file_get_contents($f), true) ?: [];
    foreach ($docs as &$d) $d['_bin'] = (string)@file_get_contents($dir . '/' . $d['id'] . '.bin'); unset($d);
    $sel = array_values(array_filter((array)($p['ids'] ?? []), 'is_string'));
    $r = wad_confirmar($docs, $sel, $wadUser);
    wad_apagar($dir);
    respond(['ok' => true] + $r);
}

if ($action === 'wa_docs_boleto_pago' || $action === 'wa_docs_boleto_excluir') {
    $p = json_decode(file_get_contents('php://input'), true) ?: []; $id = (string)($p['id'] ?? '');
    $d = wad_boletos_read(); if (!isset($d['boletos'][$id])) respond(['ok' => false, 'error' => 'Boleto não encontrado.'], 404);
    if ($action === 'wa_docs_boleto_excluir') unset($d['boletos'][$id]);
    else { $d['boletos'][$id]['pago'] = !empty($p['pago']); $d['boletos'][$id]['pago_em'] = !empty($p['pago']) ? date('c') : ''; $d['boletos'][$id]['pago_por'] = $wadUser; }
    wad_boletos_write($d); respond(['ok' => true]);
}
} catch (RuntimeException $e) { if (!empty($GLOBALS['RD_SIDE_EFFECT'])) throw $e; respond(['ok' => false, 'error' => $e->getMessage()], 422); }
respond(['ok' => false, 'error' => 'Ação inválida.'], 404);
