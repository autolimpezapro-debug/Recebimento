<?php
/**
 * Recebimento Drilling — Requisição de EPI (v3.79.0)
 *
 * Fluxo: Segurança do Trabalho solicita (colaborador, data, EPIs, motivo) → Almoxarifado
 * libera (com assinatura do colaborador na tela) ou recusa. Cada colaborador tem a sua
 * ficha de EPI (histórico de entregas com o nº do CA), exigida pela NR-6.
 *
 * Estoque ainda não contabilizado: cada EPI do catálogo tem "controla_saldo".
 *  - false (padrão): a liberação registra a entrega e a assinatura, mas NÃO baixa saldo.
 *  - true + código do estoque: a liberação dá saída no Estoque (valida saldo, atômica).
 * Depois do inventário dos EPIs, basta ligar "controla_saldo" no catálogo.
 *
 * data/epi.json (gravação atômica + trava própria). Funcionários e assinaturas são os
 * do Estoque (data/estoque.json), os mesmos usados em Ferramentas e nas saídas.
 */
if (!defined('DATA_DIR')) { http_response_code(403); exit; }
require_once __DIR__ . '/estoque_lib.php';
require_once __DIR__ . '/rd_obras.php';

const EPI_FILE = DATA_DIR . '/epi.json';
const EPI_LOCK = DATA_DIR . '/.epi.lock';
const EPI_MOTIVOS = ['ADMISSAO' => 'Admissão / primeira entrega', 'TROCA' => 'Troca por desgaste ou vencimento', 'DANIFICADO' => 'Danificado',
                     'PERDA' => 'Perda / extravio', 'TAMANHO' => 'Troca de tamanho', 'OUTRO' => 'Outro'];
const EPI_STATUS = ['PENDENTE' => 'Aguardando almoxarifado', 'LIBERADA' => 'Liberada', 'PARCIAL' => 'Liberada parcialmente',
                    'RECUSADA' => 'Recusada', 'CANCELADA' => 'Cancelada'];

function epi_fail($m, $c = 422) { respond(['ok' => false, 'error' => $m], $c); }
function epi_str($v, $n = 200) { return mb_substr(trim(str_replace("\xC2\xA0", ' ', (string)$v)), 0, $n); }
function epi_now() { return date('c'); }
function epi_num($v) { return round(max(0, (float)str_replace(',', '.', (string)$v)), 3); }
function epi_data($v) { $v = (string)$v; return preg_match('/^\d{4}-\d{2}-\d{2}$/', $v) && strtotime($v) ? $v : ''; }

function epi_vazio() { return ['versao' => 1, 'seq' => ['epi' => 0, 'req' => 0], 'catalogo' => [], 'requisicoes' => []]; }
function epi_read() {
    if (!is_file(EPI_FILE)) return epi_vazio();
    $d = json_decode((string)file_get_contents(EPI_FILE), true);
    if (!is_array($d)) epi_fail('Falha ao ler data/epi.json. Preserve o arquivo e restaure o backup.', 500);
    return $d + epi_vazio();
}
function epi_write(array $d) {
    $tmp = EPI_FILE . '.tmp';
    $j = json_encode($d, JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT);
    if ($j === false || file_put_contents($tmp, $j, LOCK_EX) === false) epi_fail('Não foi possível gravar os EPIs.', 500);
    if (is_file(EPI_FILE)) @copy(EPI_FILE, EPI_FILE . '.backup.json');
    if (!rename($tmp, EPI_FILE)) epi_fail('Falha ao persistir os EPIs.', 500);
}
function epi_with_lock(callable $fn) {
    $fp = @fopen(EPI_LOCK, 'c');
    if (!$fp || !flock($fp, LOCK_EX)) epi_fail('Não foi possível bloquear os EPIs para gravação.', 503);
    try { return $fn(); } finally { flock($fp, LOCK_UN); fclose($fp); }
}

/* ------------------------------------------------------------------ */
/* Catálogo                                                            */
/* ------------------------------------------------------------------ */

/** Situação do CA (certificado de aprovação) pela validade. */
function epi_ca_situacao(array $e) {
    $v = (string)($e['ca_validade'] ?? '');
    if ($v === '') return '';
    $dias = (int)floor((strtotime($v) - strtotime(date('Y-m-d'))) / 86400);
    return $dias < 0 ? 'VENCIDO' : ($dias <= 30 ? 'VENCE_EM_BREVE' : 'OK');
}

/** Acha o código no Estoque como foi digitado ou em maiúsculas (códigos EST-… têm letras minúsculas no final). */
function epi_cod_estoque(array $est, string $c) {
    $c = trim($c);
    if ($c === '') return '';
    if (isset($est['itens'][$c])) return $c;
    $u = strtoupper($c);
    if (isset($est['itens'][$u])) return $u;
    foreach ($est['itens'] as $k => $_) if (strcasecmp((string)$k, $c) === 0) return (string)$k;
    return '';
}

/** Código do Estoque usado para um tamanho: o do tamanho, se houver, senão o código geral do EPI. */
function epi_codigo_para(array $e, string $tam = '') {
    $porTam = (array)($e['codigos_tamanho'] ?? []);
    if ($tam !== '' && ($porTam[$tam] ?? '') !== '') return $porTam[$tam];
    return (string)($e['codigo_estoque'] ?? '');
}

function epi_view(array $e, array $est) {
    $disp = fn($it) => round((float)$it['saldo'] - (float)($it['reservado'] ?? 0), 3);
    $it = ($e['codigo_estoque'] ?? '') !== '' ? ($est['itens'][$e['codigo_estoque']] ?? null) : null;
    $e['saldo_estoque'] = $it ? $disp($it) : null;
    $e['saldos_tamanho'] = [];
    foreach ((array)($e['codigos_tamanho'] ?? []) as $t => $c) {
        $x = $est['itens'][$c] ?? null;
        $e['saldos_tamanho'][$t] = $x ? $disp($x) : null;
    }
    if (!$it && $e['saldos_tamanho']) $e['saldo_estoque'] = round(array_sum(array_map('floatval', $e['saldos_tamanho'])), 3);
    $e['estoque_descricao'] = $it['descricao'] ?? '';
    $e['ca_situacao'] = epi_ca_situacao($e);
    return $e;
}

function epi_salvar(array &$d, array $in, $usuario) {
    $nome = mb_strtoupper(epi_str($in['nome'] ?? '', 160), 'UTF-8');
    if (mb_strlen($nome) < 3) epi_fail('Informe o nome do EPI.');
    $id = (string)($in['id'] ?? '');
    foreach ($d['catalogo'] as $k => $e) if ($k !== $id && est_norm_key($e['nome']) === est_norm_key($nome)) epi_fail('Já existe um EPI com este nome.', 409);
    if ($id === '' || !isset($d['catalogo'][$id])) {
        $d['seq']['epi'] = (int)($d['seq']['epi'] ?? 0) + 1;
        $id = 'CAT-' . str_pad((string)$d['seq']['epi'], 4, '0', STR_PAD_LEFT);
        $d['catalogo'][$id] = ['id' => $id, 'criado_em' => epi_now(), 'criado_por' => $usuario, 'ativo' => true, 'controla_saldo' => false, 'historico' => []];
    }
    $e = &$d['catalogo'][$id];
    $antes = ['controla_saldo' => $e['controla_saldo'] ?? false, 'codigo_estoque' => $e['codigo_estoque'] ?? '', 'codigos_tamanho' => $e['codigos_tamanho'] ?? []];
    $e['nome'] = $nome;
    $e['ca'] = preg_replace('/\D/', '', (string)($in['ca'] ?? ($e['ca'] ?? '')));
    $e['ca_validade'] = epi_data($in['ca_validade'] ?? ($e['ca_validade'] ?? ''));
    $e['unidade'] = strtoupper(epi_str($in['unidade'] ?? ($e['unidade'] ?? 'UN'), 8)) ?: 'UN';
    $tam = $in['tamanhos'] ?? ($e['tamanhos'] ?? []);
    if (is_string($tam)) $tam = preg_split('/[,;\/]+/', $tam);
    $e['tamanhos'] = array_values(array_unique(array_filter(array_map(fn($t) => strtoupper(epi_str($t, 12)), (array)$tam))));
    $e['vida_util_dias'] = max(0, min(3650, (int)($in['vida_util_dias'] ?? ($e['vida_util_dias'] ?? 0))));
    $e['observacao'] = epi_str($in['observacao'] ?? ($e['observacao'] ?? ''), 300);
    if (array_key_exists('ativo', $in)) $e['ativo'] = !empty($in['ativo']);
    $cod = epi_str($in['codigo_estoque'] ?? ($e['codigo_estoque'] ?? ''), 40);
    if ($cod !== '') {
        $est = est_read();
        $cod = epi_cod_estoque($est, $cod);
        if ($cod === '') epi_fail('Código ' . epi_str($in['codigo_estoque'] ?? '', 40) . ' não existe no Estoque.', 404);
    }
    $e['codigo_estoque'] = $cod;
    // Código do Estoque por tamanho (ex.: bota 41 → um código, bota 42 → outro).
    $porTam = [];
    foreach ((array)($in['codigos_tamanho'] ?? ($e['codigos_tamanho'] ?? [])) as $t => $c) {
        $t = strtoupper(epi_str($t, 12)); $c0 = epi_str($c, 40);
        if ($t === '' || $c0 === '') continue;
        $est = $est ?? est_read();
        $c = epi_cod_estoque($est, $c0);
        if ($c === '') epi_fail('Código ' . $c0 . ' (tamanho ' . $t . ') não existe no Estoque.', 404);
        $porTam[$t] = $c;
    }
    $e['codigos_tamanho'] = $porTam;
    foreach (array_keys($porTam) as $t) if (!in_array((string)$t, $e['tamanhos'], true)) $e['tamanhos'][] = (string)$t;
    $e['controla_saldo'] = array_key_exists('controla_saldo', $in) ? !empty($in['controla_saldo']) : !empty($e['controla_saldo']);
    if ($e['controla_saldo'] && $cod === '' && !$porTam) epi_fail('Para controlar o saldo, vincule o EPI a um código do Estoque.');
    if ($antes['controla_saldo'] !== $e['controla_saldo'] || $antes['codigo_estoque'] !== $cod || $antes['codigos_tamanho'] != $porTam) {
        $e['historico'][] = ['em' => epi_now(), 'por' => $usuario, 'controla_saldo' => $e['controla_saldo'], 'codigo_estoque' => $cod, 'codigos_tamanho' => $porTam];
    }
    $e['atualizado_em'] = epi_now(); $e['atualizado_por'] = $usuario;
    $r = $e; unset($e);
    return $r;
}

/** Busca no Estoque para vincular um EPI (prioriza a família UC — Uniformes/EPI). */
function epi_estoque_busca(string $q) {
    $q = est_norm_key($q);
    if (mb_strlen($q) < 2) return [];
    $est = est_read(); $out = [];
    foreach ($est['itens'] as $cod => $it) {
        $txt = est_norm_key($cod . ' ' . ($it['descricao'] ?? ''));
        if (!str_contains($txt, $q)) continue;
        $out[] = ['codigo' => $cod, 'descricao' => $it['descricao'] ?? '', 'unidade' => $it['unidade'] ?? 'UN',
                  'saldo' => round((float)$it['saldo'] - (float)($it['reservado'] ?? 0), 3), 'uc' => strncmp(strtoupper($cod), 'UC', 2) === 0];
    }
    usort($out, fn($a, $b) => [!$a['uc'], $a['descricao']] <=> [!$b['uc'], $b['descricao']]);
    return array_slice($out, 0, 25);
}

/* ------------------------------------------------------------------ */
/* Requisições                                                         */
/* ------------------------------------------------------------------ */

function epi_req_view(array $r) {
    $r['status_nome'] = EPI_STATUS[$r['status']] ?? $r['status'];
    $r['motivo_nome'] = EPI_MOTIVOS[$r['motivo']] ?? $r['motivo'];
    $r['dias_aguardando'] = $r['status'] === 'PENDENTE' ? (int)floor((time() - strtotime($r['criado_em'])) / 86400) : 0;
    return $r;
}

function epi_solicitar(array &$d, array $in, $usuario) {
    $est = est_read();
    $fid = (string)($in['colaborador_id'] ?? '');
    $f = $est['funcionarios'][$fid] ?? null;
    if (!$f) epi_fail('Escolha o colaborador na lista de funcionários.');
    if (empty($f['ativo'])) epi_fail('Funcionário inativo no cadastro: ' . $f['nome'] . '.');
    $data = epi_data($in['data'] ?? '') ?: date('Y-m-d');
    $motivo = strtoupper((string)($in['motivo'] ?? ''));
    if (!isset(EPI_MOTIVOS[$motivo])) epi_fail('Escolha o motivo da requisição.');
    $itens = []; $vistos = [];
    foreach (array_slice((array)($in['itens'] ?? []), 0, 40) as $l) {
        if (!is_array($l)) continue;
        $eid = (string)($l['epi_id'] ?? '');
        $e = $d['catalogo'][$eid] ?? null;
        if (!$e || empty($e['ativo'])) epi_fail('EPI não encontrado ou inativo no catálogo.');
        $qtd = epi_num($l['qtd'] ?? 0);
        if ($qtd <= 0 || $qtd > 1000) epi_fail('Quantidade inválida para ' . $e['nome'] . '.');
        $tam = strtoupper(epi_str($l['tamanho'] ?? '', 12));
        if ($e['tamanhos'] && $tam === '') epi_fail('Informe o tamanho de ' . $e['nome'] . '.');
        $k = $eid . '|' . $tam;
        if (isset($vistos[$k])) epi_fail($e['nome'] . ' aparece duas vezes na requisição.');
        $vistos[$k] = true;
        $itens[] = ['epi_id' => $eid, 'nome' => $e['nome'], 'ca' => $e['ca'] ?? '', 'tamanho' => $tam, 'unidade' => $e['unidade'], 'qtd' => $qtd, 'qtd_liberada' => 0];
    }
    if (!$itens) epi_fail('Inclua pelo menos um EPI.');
    $d['seq']['req'] = (int)($d['seq']['req'] ?? 0) + 1;
    $id = 'EPI-' . date('Y') . '-' . str_pad((string)$d['seq']['req'], 4, '0', STR_PAD_LEFT);
    $r = ['id' => $id, 'status' => 'PENDENTE', 'colaborador_id' => $fid, 'colaborador' => $f['nome'], 'matricula' => $f['matricula'] ?? '',
          'funcao' => $f['funcao'] ?? '', 'setor' => $f['setor'] ?? '', 'data' => $data, 'motivo' => $motivo,
          'observacao' => epi_str($in['observacao'] ?? '', 400), 'itens' => $itens,
          'solicitado_por' => $usuario, 'criado_em' => epi_now(), 'eventos' => [['em' => epi_now(), 'por' => $usuario, 'acao' => 'Solicitada']]];
    $d['requisicoes'][$id] = $r;
    return $r;
}

function epi_cancelar(array &$d, array $in, $usuario) {
    $id = (string)($in['id'] ?? '');
    if (!isset($d['requisicoes'][$id])) epi_fail('Requisição não encontrada.', 404);
    $r = &$d['requisicoes'][$id];
    if ($r['status'] !== 'PENDENTE') epi_fail('Só requisições aguardando o almoxarifado podem ser canceladas.', 409);
    $r['status'] = 'CANCELADA';
    $r['eventos'][] = ['em' => epi_now(), 'por' => $usuario, 'acao' => 'Cancelada', 'motivo' => epi_str($in['motivo'] ?? '', 200)];
    $x = $r; unset($r);
    return $x;
}

function epi_recusar(array &$d, array $in, $usuario) {
    $id = (string)($in['id'] ?? '');
    if (!isset($d['requisicoes'][$id])) epi_fail('Requisição não encontrada.', 404);
    $r = &$d['requisicoes'][$id];
    if ($r['status'] !== 'PENDENTE') epi_fail('Esta requisição já foi atendida.', 409);
    $mot = epi_str($in['motivo'] ?? '', 300);
    if (mb_strlen($mot) < 5) epi_fail('Explique o motivo da recusa.');
    $r['status'] = 'RECUSADA'; $r['recusa_motivo'] = $mot; $r['atendido_por'] = $usuario; $r['atendido_em'] = epi_now();
    $r['eventos'][] = ['em' => epi_now(), 'por' => $usuario, 'acao' => 'Recusada', 'motivo' => $mot];
    $x = $r; unset($r);
    return $x;
}

/**
 * Libera a requisição: grava a assinatura do colaborador (no Estoque, como as demais retiradas)
 * e, só para os EPIs com controle de saldo ligado, dá saída no Estoque. Tudo ou nada.
 * $in['liberar'] = [indice => qtd] (opcional; padrão = tudo o que foi pedido).
 */
function epi_liberar(array &$d, array $in, $usuario) {
    $id = (string)($in['id'] ?? '');
    if (!isset($d['requisicoes'][$id])) epi_fail('Requisição não encontrada.', 404);
    $r = $d['requisicoes'][$id];
    if ($r['status'] !== 'PENDENTE') epi_fail('Esta requisição já foi atendida.', 409);
    $lib = (array)($in['liberar'] ?? []);
    $total = 0; $parcial = false;
    foreach ($r['itens'] as $i => $it) {
        $q = array_key_exists((string)$i, $lib) || array_key_exists($i, $lib) ? epi_num($lib[$i] ?? $lib[(string)$i]) : $it['qtd'];
        if ($q > $it['qtd']) epi_fail('Não é possível liberar mais do que foi pedido de ' . $it['nome'] . '.');
        if ($q < $it['qtd']) $parcial = true;
        $r['itens'][$i]['qtd_liberada'] = $q; $total += $q;
    }
    if ($total <= 0) epi_fail('Nada a liberar. Para não entregar nada, use Recusar.');
    $ass = (array)($in['assinatura'] ?? []);
    if (($ass['funcionario_id'] ?? '') !== $r['colaborador_id']) epi_fail('Quem assina deve ser o próprio colaborador da requisição (' . $r['colaborador'] . ').');

    $res = est_with_lock(function () use (&$r, $d, $ass, $usuario, $id) {
        $est = est_read();
        $linhas = []; $semBaixa = [];
        foreach ($r['itens'] as $i => $it) {
            if ($it['qtd_liberada'] <= 0) continue;
            $e = $d['catalogo'][$it['epi_id']] ?? [];
            $codBaixa = epi_codigo_para($e, (string)($it['tamanho'] ?? ''));
            if (!empty($e['controla_saldo']) && $codBaixa !== '') {
                $linhas[] = ['descricao' => $est['itens'][$codBaixa]['descricao'] ?? $it['nome'], 'codigo' => $codBaixa,
                             'quantidade' => $it['qtd_liberada'], 'observacao' => 'EPI ' . $it['nome'] . ($it['tamanho'] ? ' (' . $it['tamanho'] . ')' : '')];
                $r['itens'][$i]['baixou_estoque'] = $codBaixa;
            } else { $r['itens'][$i]['baixou_estoque'] = ''; $semBaixa[] = $it['nome']; }
        }
        if ($linhas) { $prova = $est; est_execute_saida($prova, $linhas, ['origem' => 'EPI', 'documento' => $id]); }   // valida saldo antes de gravar a assinatura
        $assin = est_assinatura_salvar($est, $ass, $id, $usuario);
        $movs = $linhas ? est_execute_saida($est, $linhas, ['origem' => 'EPI', 'documento' => $id, 'solicitante' => $r['solicitado_por'],
            'setor' => 'Segurança do Trabalho — EPI', 'finalidade' => 'EPI para ' . $r['colaborador'] . ' · ' . (EPI_MOTIVOS[$r['motivo']] ?? ''),
            'usuario' => $usuario, 'assinatura_id' => $assin['id'], 'recebedor' => $assin['nome']]) : [];
        est_write($est);
        return ['assinatura' => $assin, 'movimentos' => array_map(fn($m) => $m['id'] ?? '', $movs), 'sem_baixa' => $semBaixa];
    });
    $r['status'] = $parcial ? 'PARCIAL' : 'LIBERADA';
    $r['atendido_por'] = $usuario; $r['atendido_em'] = epi_now();
    $r['assinatura_id'] = $res['assinatura']['id']; $r['assinado_em'] = $res['assinatura']['em'];
    $r['movimentos_estoque'] = array_values(array_filter($res['movimentos']));
    $r['observacao_almox'] = epi_str($in['observacao'] ?? '', 300);
    $r['eventos'][] = ['em' => epi_now(), 'por' => $usuario, 'acao' => $parcial ? 'Liberada parcialmente' : 'Liberada',
                       'sem_baixa' => $res['sem_baixa']];
    $d['requisicoes'][$id] = $r;
    return $r;
}

/* ------------------------------------------------------------------ */
/* Painel, ficha e comprovante                                         */
/* ------------------------------------------------------------------ */

function epi_painel(array $d) {
    $est = est_read();
    $cat = array_map(fn($e) => epi_view($e, $est), array_values($d['catalogo']));
    usort($cat, fn($a, $b) => [!$a['ativo'], $a['nome']] <=> [!$b['ativo'], $b['nome']]);
    $reqs = array_map('epi_req_view', array_values($d['requisicoes']));
    usort($reqs, fn($a, $b) => strcmp($b['criado_em'], $a['criado_em']));
    $pend = array_values(array_filter($reqs, fn($r) => $r['status'] === 'PENDENTE'));
    $mes = date('Y-m');
    $entreguesMes = 0;
    foreach ($reqs as $r) if (in_array($r['status'], ['LIBERADA', 'PARCIAL'], true) && substr($r['atendido_em'] ?? '', 0, 7) === $mes)
        foreach ($r['itens'] as $i) $entreguesMes += $i['qtd_liberada'];
    $ativos = array_filter($cat, fn($e) => $e['ativo']);
    $func = [];
    foreach ($est['funcionarios'] ?? [] as $f) if (!empty($f['ativo'])) $func[] = ['id' => $f['id'], 'nome' => $f['nome'], 'matricula' => $f['matricula'] ?? '', 'funcao' => $f['funcao'] ?? '', 'setor' => $f['setor'] ?? ''];
    usort($func, fn($a, $b) => strcmp($a['nome'], $b['nome']));
    return [
        'kpis' => ['pendentes' => count($pend), 'entregues_mes' => $entreguesMes, 'epis' => count($ativos),
                   'sem_contagem' => count(array_filter($ativos, fn($e) => empty($e['controla_saldo']))),
                   'ca_alerta' => count(array_filter($ativos, fn($e) => in_array($e['ca_situacao'], ['VENCIDO', 'VENCE_EM_BREVE'], true)))],
        'pendentes' => $pend, 'recentes' => array_slice($reqs, 0, 300), 'catalogo' => $cat, 'funcionarios' => $func,
        'motivos' => EPI_MOTIVOS, 'status' => EPI_STATUS,
    ];
}

/** Ficha de EPI do colaborador: tudo o que foi entregue, com CA e assinatura. */
function epi_ficha(array $d, string $fid) {
    $est = est_read();
    $f = $est['funcionarios'][$fid] ?? null;
    if (!$f) epi_fail('Funcionário não encontrado.', 404);
    $ent = []; $reqs = [];
    foreach ($d['requisicoes'] as $r) {
        if ($r['colaborador_id'] !== $fid) continue;
        $reqs[] = epi_req_view($r);
        if (!in_array($r['status'], ['LIBERADA', 'PARCIAL'], true)) continue;
        foreach ($r['itens'] as $i) {
            if ($i['qtd_liberada'] <= 0) continue;
            $e = $d['catalogo'][$i['epi_id']] ?? [];
            $vida = (int)($e['vida_util_dias'] ?? 0);
            $ent[] = ['data' => substr($r['atendido_em'], 0, 10), 'requisicao' => $r['id'], 'epi' => $i['nome'], 'ca' => $i['ca'], 'tamanho' => $i['tamanho'],
                      'qtd' => $i['qtd_liberada'], 'unidade' => $i['unidade'], 'motivo' => EPI_MOTIVOS[$r['motivo']] ?? $r['motivo'],
                      'troca_prevista' => $vida ? date('Y-m-d', strtotime(substr($r['atendido_em'], 0, 10) . ' +' . $vida . ' days')) : '',
                      'assinatura_id' => $r['assinatura_id'] ?? ''];
        }
    }
    usort($ent, fn($a, $b) => strcmp($b['data'], $a['data']));
    usort($reqs, fn($a, $b) => strcmp($b['criado_em'], $a['criado_em']));
    return ['funcionario' => $f, 'entregas' => $ent, 'requisicoes' => $reqs];
}

function epi_ass_img(array $est, string $assId) {
    $a = $est['assinaturas'][$assId] ?? null;
    if (!$a || !is_file(EST_ASS_DIR . '/' . $a['arquivo'])) return '';
    return 'data:image/png;base64,' . base64_encode((string)file_get_contents(EST_ASS_DIR . '/' . $a['arquivo']));
}

/** Ficha de EPI imprimível (NR-6): todas as entregas do colaborador com a assinatura de cada uma. */
function epi_ficha_html(array $d, string $fid) {
    $x = epi_ficha($d, $fid); $est = est_read();
    $h = fn($v) => htmlspecialchars((string)$v, ENT_QUOTES, 'UTF-8');
    $dt = fn($v) => $v ? date('d/m/Y', strtotime($v)) : '—';
    $f = $x['funcionario']; $linhas = '';
    foreach ($x['entregas'] as $e) {
        $img = $e['assinatura_id'] ? epi_ass_img($est, $e['assinatura_id']) : '';
        $linhas .= '<tr><td>' . $dt($e['data']) . '</td><td>' . $h($e['epi']) . ($e['tamanho'] ? ' · ' . $h($e['tamanho']) : '') . '</td><td>' . $h($e['ca'] ?: '—') . '</td><td style="text-align:right">'
            . $h(est_num($e['qtd'])) . ' ' . $h($e['unidade']) . '</td><td>' . $h($e['motivo']) . '</td><td>' . $dt($e['troca_prevista']) . '</td><td>'
            . ($img ? '<img src="' . $img . '" alt="Assinatura" style="height:38px">' : '—') . '</td></tr>';
    }
    return '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Ficha de EPI — ' . $h($f['nome']) . '</title>
<style>body{font:12px/1.45 Arial,sans-serif;color:#111;max-width:980px;margin:20px auto;padding:0 14px}h1{font-size:17px;margin:0}table{width:100%;border-collapse:collapse;margin:12px 0}td,th{border:1px solid #bbb;padding:5px 7px;text-align:left;vertical-align:middle}th{background:#f1f3f6}.mut{color:#666}.g{display:grid;grid-template-columns:1fr 1fr;gap:4px 18px;margin-top:10px}button{margin-top:10px;padding:8px 14px}@media print{button{display:none}}</style></head><body>
<div style="display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #0b1b3a;padding-bottom:8px"><div><h1>Ficha de controle de EPI</h1><div class="mut">Drilling do Brasil — Segurança do Trabalho · NR-6</div></div><div class="mut">Emitida em ' . date('d/m/Y H:i') . '</div></div>
<div class="g"><div><b>Colaborador:</b> ' . $h($f['nome']) . '</div><div><b>Matrícula:</b> ' . $h($f['matricula'] ?? '' ?: '—') . '</div><div><b>Função:</b> ' . $h(($f['funcao'] ?? '') ?: '—') . '</div><div><b>Setor:</b> ' . $h(($f['setor'] ?? '') ?: '—') . '</div></div>
<table><thead><tr><th>Data</th><th>EPI</th><th>CA</th><th style="text-align:right">Qtd</th><th>Motivo</th><th>Troca prevista</th><th>Assinatura</th></tr></thead><tbody>'
        . ($linhas ?: '<tr><td colspan="7" class="mut">Nenhuma entrega registrada.</td></tr>') . '</tbody></table>
<p class="mut">Declaro ter recebido os EPIs acima, gratuitamente, e ter sido orientado sobre o uso, a guarda e a conservação, comprometendo-me a usá-los apenas para a finalidade a que se destinam e a comunicar qualquer alteração que os torne impróprios para uso (NR-6, item 6.7.1).</p>
<button onclick="print()">Imprimir / salvar em PDF</button></body></html>';
}

/** Comprovante de uma requisição liberada. */
function epi_comprovante_html(array $d, string $id) {
    $r = $d['requisicoes'][$id] ?? null;
    if (!$r || !in_array($r['status'], ['LIBERADA', 'PARCIAL'], true)) return null;
    $est = est_read();
    $h = fn($v) => htmlspecialchars((string)$v, ENT_QUOTES, 'UTF-8');
    $img = epi_ass_img($est, (string)($r['assinatura_id'] ?? ''));
    $linhas = '';
    foreach ($r['itens'] as $i) $linhas .= '<tr><td>' . $h($i['nome']) . ($i['tamanho'] ? ' · ' . $h($i['tamanho']) : '') . '</td><td>' . $h($i['ca'] ?: '—') . '</td><td style="text-align:right">' . $h(est_num($i['qtd'])) . '</td><td style="text-align:right"><b>' . $h(est_num($i['qtd_liberada'])) . '</b> ' . $h($i['unidade']) . '</td></tr>';
    return '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Entrega de EPI ' . $h($id) . '</title>
<style>body{font:13px/1.45 Arial,sans-serif;color:#111;max-width:760px;margin:24px auto;padding:0 16px}h1{font-size:18px;margin:0}table{width:100%;border-collapse:collapse;margin:14px 0}td,th{border:1px solid #bbb;padding:6px 8px;text-align:left}th{background:#f1f3f6}.mut{color:#666}.ass{text-align:center;margin-top:18px}.ass img{max-width:340px;border-bottom:1px solid #333}button{margin-top:10px;padding:8px 14px}@media print{button{display:none}}</style></head><body>
<div style="display:flex;justify-content:space-between;border-bottom:2px solid #0b1b3a;padding-bottom:8px"><div><h1>Comprovante de entrega de EPI</h1><div class="mut">Drilling do Brasil — Almoxarifado / Segurança do Trabalho</div></div><div style="text-align:right"><b>' . $h($id) . '</b><br>' . $h(date('d/m/Y H:i', strtotime($r['atendido_em']))) . '</div></div>
<p><b>Colaborador:</b> ' . $h($r['colaborador']) . ($r['funcao'] ? ' · ' . $h($r['funcao']) : '') . '<br><b>Data da requisição:</b> ' . $h(date('d/m/Y', strtotime($r['data']))) . ' · <b>Motivo:</b> ' . $h(EPI_MOTIVOS[$r['motivo']] ?? $r['motivo'])
        . '<br><b>Solicitado por:</b> ' . $h($r['solicitado_por']) . ' · <b>Liberado por:</b> ' . $h($r['atendido_por']) . '</p>
<table><thead><tr><th>EPI</th><th>CA</th><th style="text-align:right">Pedido</th><th style="text-align:right">Entregue</th></tr></thead><tbody>' . $linhas . '</tbody></table>
<div class="ass"><p>Declaro que recebi os EPIs acima e fui orientado sobre o uso correto (NR-6).</p>' . ($img ? '<img src="' . $img . '" alt="Assinatura">' : '') . '<p><b>' . $h($r['colaborador']) . '</b></p></div>
<button onclick="print()">Imprimir / salvar em PDF</button></body></html>';
}

/* ------------------------------------------------------------------ */
/* Carga inicial: funcionários com cargo (planilha do RH)              */
/* ------------------------------------------------------------------ */

/** Acrescenta ao cadastro do Estoque quem falta e preenche a função de quem está sem. Não inativa ninguém. */
function epi_carga_funcionarios(string $arquivo, string $marca) {
    if (!is_file($arquivo) || is_file($marca)) return null;
    $lista = json_decode((string)file_get_contents($arquivo), true);
    if (!is_array($lista)) return null;
    return est_with_lock(function () use ($lista, $marca) {
        $db = est_read(); $now = est_now(); $novos = 0; $funcoes = 0;
        $porChave = [];
        foreach ($db['funcionarios'] ?? [] as $id => $f) $porChave[est_func_chave($f['nome'])] = $id;
        foreach ($lista as $p) {
            $nome = est_func_nome($p['nome'] ?? '');
            if (mb_strlen($nome) < 5 || !str_contains($nome, ' ')) continue;
            $fun = est_str($p['funcao'] ?? '', 80);
            $k = est_func_chave($nome);
            if (isset($porChave[$k])) {
                $f = &$db['funcionarios'][$porChave[$k]];
                if (($f['funcao'] ?? '') === '' && $fun !== '') { $f['funcao'] = $fun; $f['atualizado_em'] = $now; $funcoes++; }
                unset($f);
                continue;
            }
            $db['sequencia']['func'] = (int)($db['sequencia']['func'] ?? 0) + 1;
            $id = 'FUN-' . str_pad((string)$db['sequencia']['func'], 4, '0', STR_PAD_LEFT);
            $db['funcionarios'][$id] = ['id' => $id, 'nome' => $nome, 'matricula' => '', 'setor' => '', 'funcao' => $fun, 'ativo' => true,
                'origem' => 'planilha-rh', 'criado_em' => $now, 'criado_por' => 'carga-inicial'];
            $porChave[$k] = $id; $novos++;
        }
        est_write($db);
        @file_put_contents($marca, json_encode(['em' => $now, 'novos' => $novos, 'funcoes' => $funcoes]), LOCK_EX);
        return ['novos' => $novos, 'funcoes' => $funcoes];
    });
}

/**
 * Carga única do catálogo de EPI a partir dos pedidos de compra já recebidos.
 * Só inclui EPIs cujo nome ainda não existe; não liga o controle de saldo (estoque de EPI ainda não contado).
 */
function epi_carga_catalogo(string $arquivo, string $marca) {
    if (!is_file($arquivo) || is_file($marca)) return null;
    $lista = json_decode((string)file_get_contents($arquivo), true);
    if (!is_array($lista)) return null;
    return epi_with_lock(function () use ($lista, $marca) {
        $d = epi_read(); $est = est_read(); $novos = 0; $pulados = 0;
        $nomes = [];
        foreach ($d['catalogo'] as $e) $nomes[est_norm_key($e['nome'])] = true;
        foreach ($lista as $p) {
            $nome = mb_strtoupper(epi_str($p['nome'] ?? '', 160), 'UTF-8');
            if (mb_strlen($nome) < 3 || isset($nomes[est_norm_key($nome)])) { $pulados++; continue; }
            $cod = epi_cod_estoque($est, (string)($p['codigo_estoque'] ?? ''));
            $porTam = [];
            foreach ((array)($p['codigos_tamanho'] ?? []) as $t => $c) if (($c = epi_cod_estoque($est, (string)$c)) !== '') $porTam[strtoupper((string)$t)] = $c;
            $tams = array_values(array_unique(array_map('strval', array_merge((array)($p['tamanhos'] ?? []), array_keys($porTam)))));
            $d['seq']['epi'] = (int)($d['seq']['epi'] ?? 0) + 1;
            $id = 'CAT-' . str_pad((string)$d['seq']['epi'], 4, '0', STR_PAD_LEFT);
            $d['catalogo'][$id] = ['id' => $id, 'nome' => $nome, 'ca' => preg_replace('/\D/', '', (string)($p['ca'] ?? '')), 'ca_validade' => '',
                'unidade' => strtoupper(epi_str($p['unidade'] ?? 'UN', 8)) ?: 'UN', 'tamanhos' => $tams, 'vida_util_dias' => 0,
                'observacao' => epi_str($p['observacao'] ?? '', 300), 'ativo' => true, 'codigo_estoque' => $cod, 'codigos_tamanho' => $porTam,
                'controla_saldo' => false, 'origem' => 'pedidos-recebidos', 'pedidos' => array_values(array_map('intval', (array)($p['pedidos'] ?? []))),
                'qtd_recebida' => (float)($p['qtd_recebida'] ?? 0), 'historico' => [],
                'criado_em' => epi_now(), 'criado_por' => 'carga-inicial'];
            $nomes[est_norm_key($nome)] = true; $novos++;
        }
        epi_write($d);
        @file_put_contents($marca, json_encode(['em' => epi_now(), 'novos' => $novos, 'pulados' => $pulados]), LOCK_EX);
        return ['novos' => $novos, 'pulados' => $pulados];
    });
}
