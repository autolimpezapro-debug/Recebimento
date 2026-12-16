<?php
/**
 * Recebimento Drilling — v3.78.1: vencimentos a pagar (duplicatas das NFs + boletos importados).
 * Avisa pelo sino/push e e-mail nos marcos 7, 3, 1 e 0 dias antes e repete todo dia depois de vencido (mesma regra e destinatários
 * dos alertas de locação). Só considera vencimentos a partir da data de ativação (não alerta o histórico antigo).
 * Estado: data/vencimentos.json
 */
if (!defined('DATA_DIR')) { http_response_code(403); exit; }
require_once __DIR__ . '/nfmail_lib.php';
require_once __DIR__ . '/whatsapp_docs_lib.php';
const VCM_FILE = DATA_DIR . '/vencimentos.json';
const VCM_LOCK = DATA_DIR . '/.vencimentos.lock';

function vcm_estado(): array {
    $j = is_file(VCM_FILE) ? json_decode((string)@file_get_contents(VCM_FILE), true) : null;
    return (is_array($j) ? $j : []) + ['desde' => '', 'pagos' => [], 'enviados' => [], 'vencidos' => [], 'ultima_verificacao' => null];
}
function vcm_gravar(array $e): void {
    $t = VCM_FILE . '.tmp';
    if (@file_put_contents($t, json_encode($e, JSON_UNESCAPED_UNICODE), LOCK_EX) === false || !@rename($t, VCM_FILE)) throw new RuntimeException('Não foi possível gravar vencimentos.');
    @chmod(VCM_FILE, 0640);
}
/** Lista de obrigações em aberto: boletos não pagos + duplicatas de NF sem boleto vinculado. */
function vcm_itens(?array $est = null): array {
    $est = $est ?? vcm_estado(); $hoje = date('Y-m-d'); $desde = $est['desde'] ?: $hoje; $out = [];
    $notas = nfm_read()['notas']; $vinc = [];
    foreach (wad_boletos_read()['boletos'] as $b) {
        if (!empty($b['pago']) || ($b['vencimento'] ?? '') === '') continue;
        $v = wad_vincular($b, $notas); if ($v['nf_id'] !== '') $vinc[$v['nf_id']] = true;
        $out[] = ['chave' => $b['id'], 'tipo' => 'Boleto', 'fornecedor' => $b['beneficiario'] ?: 'Beneficiário não lido', 'doc' => $b['nf'] ? 'NF ' . $b['nf'] : $b['arquivo'], 'valor' => (float)$b['valor'], 'venc' => $b['vencimento']];
    }
    foreach ($notas as $n) {
        if (($n['tipo'] ?? '') !== 'NFE' || !empty($n['cancelada']) || isset($vinc[$n['id']])) continue;
        $ev = nfm_pagamento_evidencia($n['pagamento'] ?? [], (string)($n['emissao'] ?? '')); if ($ev['forma'] !== 'prazo') continue;
        foreach (($n['pagamento']['dup'] ?? []) as $i => $d) {
            $ch = $n['id'] . '#' . $i; if (!empty($est['pagos'][$ch]) || ($d['venc'] ?? '') === '') continue;
            $out[] = ['chave' => $ch, 'tipo' => 'NF', 'fornecedor' => $n['emitente_nome'] ?: 'Fornecedor não lido', 'doc' => 'NF ' . $n['numero'] . (count($n['pagamento']['dup']) > 1 ? ' · parc. ' . ($i + 1) . '/' . count($n['pagamento']['dup']) : ''), 'valor' => (float)($d['valor'] ?: ($n['valor'] ?? 0)), 'venc' => $d['venc']];
        }
    }
    foreach ($out as $k => &$o) { $o['dias'] = (int)round((strtotime($o['venc']) - strtotime($hoje)) / 86400); $o['antigo'] = $o['venc'] < $desde; } unset($o);
    usort($out, fn($a, $b) => strcmp($a['venc'], $b['venc']));
    return $out;
}
function vcm_rotulo(int $d): string { return $d < 0 ? 'VENCIDO há ' . (-$d) . ' dia(s)' : ($d === 0 ? 'vence HOJE' : ($d === 1 ? 'vence amanhã' : 'vence em ' . $d . ' dias')); }

function vcm_verificar(string $motivo = 'batimento', bool $forcar = false): array {
    $fp = @fopen(VCM_LOCK, 'c'); if (!$fp || !flock($fp, LOCK_EX | LOCK_NB)) return ['ok' => true, 'ocupado' => true];
    try {
        $est = vcm_estado(); if ($est['desde'] === '') $est['desde'] = date('Y-m-d');
        $est['ultima_verificacao'] = date('c');
        require_once __DIR__ . '/locacoes_alertas_lib.php'; $cfg = lal_config(); $marcos = $cfg['marcos']; sort($marcos); $maior = $marcos ? max($marcos) : 7;
        $lista = []; $agora = time(); $chaves = [];
        foreach (vcm_itens($est) as $i) {
            if ($i['antigo'] && !$forcar) continue; $chaves[$i['chave']] = true; $c = $i['chave'] . '|' . $i['venc'];
            if ($i['dias'] < 0) {
                $u = $est['vencidos'][$i['chave']] ?? [];
                if ($forcar || ($u['venc'] ?? '') !== $i['venc'] || $agora - (int)($u['ts'] ?? 0) >= $cfg['repetir_vencida_horas'] * 3600) { $lista[] = $i; $est['vencidos'][$i['chave']] = ['ts' => $agora, 'venc' => $i['venc']]; }
                continue;
            }
            if ($i['dias'] > $maior) continue;
            $m = null; foreach ($marcos as $x) if ($i['dias'] <= $x) { $m = $x; break; } if ($m === null) continue;
            if ($forcar || empty($est['enviados'][$c . '|' . $m])) { $lista[] = $i; foreach ($marcos as $x) if ($x >= $m) $est['enviados'][$c . '|' . $x] = $agora; }
        }
        $est['vencidos'] = array_intersect_key($est['vencidos'], $chaves);
        foreach (array_keys($est['enviados']) as $k) if (!isset($chaves[explode('|', $k)[0]])) unset($est['enviados'][$k]);
        $res = ['ok' => true, 'avisados' => count($lista), 'sino' => false, 'email' => false, 'motivo' => $motivo];
        if ($lista) {
            $venc = count(array_filter($lista, fn($i) => $i['dias'] < 0));
            $tit = $venc ? '⚠ Pagamentos: ' . $venc . ' vencido(s)' : '⏰ Pagamentos: ' . count($lista) . ' vencendo';
            $linhas = array_map(fn($i) => $i['fornecedor'] . ' — ' . $i['doc'] . ' · R$ ' . number_format($i['valor'], 2, ',', '.') . ' · ' . vcm_rotulo($i['dias']), $lista);
            if ($cfg['sino']) { try { require_once __DIR__ . '/notify_lib.php'; notif_publish(['tipo' => 'sistema', 'modulo' => 'pedidos', 'titulo' => $tit, 'texto' => implode(' · ', array_slice($linhas, 0, 3)) . (count($linhas) > 3 ? ' …' : ''), 'url' => '?pagina=nfmail']); $res['sino'] = true; } catch (Throwable $e) { error_log('Vencimentos/sino: ' . $e->getMessage()); } }
            if ($cfg['email']) { try { require_once __DIR__ . '/alertas_lib.php'; $ac = alt_config(); $para = $cfg['emails'] ?: $ac['emails'];
                if ($para) { $h = fn($s) => htmlspecialchars((string)$s, ENT_QUOTES, 'UTF-8'); $html = '<div style="font-family:Arial,sans-serif"><h3>' . $h($tit) . '</h3><ul>' . implode('', array_map(fn($l) => '<li>' . $h($l) . '</li>', $linhas)) . '</ul><p style="color:#667085;font-size:12px">Pague ou marque como pago no sistema (Caixa de NFs > Vencimentos a pagar).</p></div>'; alt_email_enviar($ac, $tit, $html, $tit . "\n\n" . implode("\n", $linhas), $para); $res['email'] = true; } }
                catch (Throwable $e) { error_log('Vencimentos/e-mail: ' . $e->getMessage()); } }
        }
        vcm_gravar($est); return $res;
    } finally { flock($fp, LOCK_UN); fclose($fp); }
}
function vcm_tick(): void {
    $e = vcm_estado(); if (!empty($e['ultima_verificacao']) && time() - strtotime($e['ultima_verificacao']) < 1800) return;
    try { vcm_verificar('batimento'); } catch (Throwable $x) { error_log('Vencimentos: ' . $x->getMessage()); }
}
function vcm_marcar(string $chave, bool $pago): void {
    $e = vcm_estado();
    if (str_starts_with($chave, 'BOL-')) { $d = wad_boletos_read(); if (!isset($d['boletos'][$chave])) throw new RuntimeException('Boleto não encontrado.'); $d['boletos'][$chave]['pago'] = $pago; $d['boletos'][$chave]['pago_em'] = $pago ? date('c') : ''; wad_boletos_write($d); return; }
    if ($pago) $e['pagos'][$chave] = date('c'); else unset($e['pagos'][$chave]);
    vcm_gravar($e);
}
