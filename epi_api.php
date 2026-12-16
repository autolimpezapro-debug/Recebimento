<?php
/** Recebimento Drilling — rotas epi_* (v3.79.0). Incluído por api.php depois do portão de permissões. */
if (!defined('DATA_DIR')) { http_response_code(403); exit; }
require_once __DIR__ . '/epi_lib.php';

$epiUser = (function_exists('rd_login_info') && is_array(rd_login_info())) ? rd_login_info()['username'] : 'operador-local';
$epiMet = $_SERVER['REQUEST_METHOD'] ?? 'GET';
$epiPode = fn($op) => !function_exists('rd_perm') || rd_perm('epi', $op);

if ($epiMet === 'GET') {
    switch ($action) {
        case 'epi_painel':
            $p = epi_painel(epi_read());
            $p['pode'] = ['solicitar' => $epiPode('criar'), 'liberar' => $epiPode('aprovar'), 'catalogo' => $epiPode('editar')];
            respond(['ok' => true] + $p);
        case 'epi_ficha': respond(['ok' => true] + epi_ficha(epi_read(), (string)($_GET['id'] ?? '')));
        case 'epi_estoque_busca': respond(['ok' => true, 'itens' => epi_estoque_busca((string)($_GET['q'] ?? ''))]);
        case 'epi_comprovante':
        case 'epi_ficha_imprimir':
            $id = preg_replace('/[^A-Za-z0-9-]/', '', (string)($_GET['id'] ?? ''));
            $html = $action === 'epi_comprovante' ? epi_comprovante_html(epi_read(), $id) : epi_ficha_html(epi_read(), $id);
            if ($html === null) epi_fail('Entrega não encontrada.', 404);
            header('Content-Type: text/html; charset=utf-8');
            header("Content-Security-Policy: default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'");
            echo $html; exit;
    }
    epi_fail('Ação de EPI inválida', 400);
}
if ($epiMet !== 'POST') epi_fail('Método não permitido', 405);
$raw = (string)file_get_contents('php://input');
if (strlen($raw) > 4 * 1024 * 1024) epi_fail('Corpo muito grande', 413);
$body = json_decode($raw, true);
if (!is_array($body)) epi_fail('Dados inválidos', 400);

$res = epi_with_lock(function () use ($action, $body, $epiUser) {
    $d = epi_read();
    switch ($action) {
        case 'epi_salvar': $r = ['epi' => epi_salvar($d, $body, $epiUser)]; break;
        case 'epi_solicitar': $r = ['requisicao' => epi_solicitar($d, $body, $epiUser)]; break;
        case 'epi_cancelar': $r = ['requisicao' => epi_cancelar($d, $body, $epiUser)]; break;
        case 'epi_recusar': $r = ['requisicao' => epi_recusar($d, $body, $epiUser)]; break;
        case 'epi_liberar': $r = ['requisicao' => epi_liberar($d, $body, $epiUser)]; break;
        default: epi_fail('Ação de EPI inválida', 400);
    }
    epi_write($d);
    return $r;
});

// Avisos (sino + push conforme as regras do administrador).
if (isset($res['requisicao']) && in_array($action, ['epi_solicitar', 'epi_liberar', 'epi_recusar'], true)) {
    $q = $res['requisicao'];
    $resumo = implode(', ', array_map(fn($i) => est_num($i['qtd']) . '× ' . $i['nome'] . ($i['tamanho'] ? ' (' . $i['tamanho'] . ')' : ''), $q['itens']));
    if (function_exists('append_event')) append_event(0, 'estoque', 'EPI ' . $q['id'] . ' · ' . $q['colaborador'] . ' · ' . $q['status']);
    if (is_file(__DIR__ . '/notify_lib.php')) {
        require_once __DIR__ . '/notify_lib.php';
        $tit = ['epi_solicitar' => 'Nova requisição de EPI • ', 'epi_liberar' => 'EPI liberado • ', 'epi_recusar' => 'EPI recusado • '][$action] . $q['colaborador'];
        notif_evento('epi', $tit, $q['id'] . ' · ' . $resumo . ' · por ' . $epiUser, '/', $epiUser);
    }
}
respond(['ok' => true] + $res);
