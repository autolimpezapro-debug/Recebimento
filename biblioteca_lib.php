<?php
/**
 * Recebimento Drilling — Biblioteca técnica de manutenção (v3.78.1), SÓ CONSULTA.
 * Óleos/fluidos por equipamento (matriz equipamento × sistema) e filtros por equipamento (código, fabricante, posição).
 * Dados fixos em biblioteca/*.json (vêm da planilha "Relação Equipamentos x Óleos" e "Filtros controle"); nada é gravado aqui.
 * Os dois arquivos grafam o equipamento de jeitos diferentes (CP02/CP-02, EE-MBG.24/EE-MBG24, ER-BS400.01/ER-BS400-1…):
 * bib_chave() junta os dois no mesmo equipamento.
 */
if (!defined('DATA_DIR')) { http_response_code(403); exit; }

function bib_chave(string $cod): string {
    $k = strtoupper(preg_replace('/[^A-Za-z0-9]/', '', $cod));
    $k = preg_replace('/^(ERBS400)0*([1-3])$/', '$1-$2', $k);   // ER-BS400.01 / ER-BS400-1
    $k = preg_replace('/^(ERCR180)01$/', '$1', $k);            // ER-CR180.01 / ER-CR180
    $k = preg_replace('/^(EESD30)E$/', '$1', $k);              // EE-SD30E / EE-SD30
    return $k;
}
function bib_json(string $arq): array {
    $p = __DIR__ . '/biblioteca/' . $arq;
    $d = is_file($p) ? json_decode((string)file_get_contents($p), true) : null;
    return is_array($d) ? $d : [];
}

function bib_dados(): array {
    $L = bib_json('lubrificantes.json'); $F = bib_json('filtros.json');
    $eq = [];   // chave → ['codigo','sistemas'=>[],'filtros'=>[]]
    $cats = [];
    foreach (($L['categorias'] ?? []) as $c) $cats[] = ['id' => $c['id'], 'nome' => $c['nome'], 'classe' => $c['classe']];
    foreach (($L['equipamentos'] ?? []) as $e) {
        $k = bib_chave($e['codigo']);
        $eq[$k] = ['chave' => $k, 'codigo' => $e['codigo'], 'ordem' => (int)($e['ordem'] ?? 0), 'sistemas' => [], 'filtros' => []];
        foreach ($e['sistemas'] as $s) $eq[$k]['sistemas'][] = ['categoria_id' => $s['categoriaId'], 'categoria' => $s['categoria'], 'especificacao' => $s['especificacao']];
    }
    $refStatus = [];
    foreach (($F['referencias'] ?? []) as $r) $refStatus[$r['codigoNorm']] = $r['status'];
    $fabr = []; $sub = [];
    foreach (($F['aplicacoes'] ?? []) as $a) {
        $k = bib_chave($a['equipamento']);
        if (!isset($eq[$k])) $eq[$k] = ['chave' => $k, 'codigo' => $a['equipamento'], 'ordem' => 1000 + count($eq), 'sistemas' => [], 'filtros' => []];
        $fb = trim((string)($a['fabricanteNorm'] ?: $a['fabricanteOriginal']));
        if (!preg_match('/[A-Za-z]/', $fb)) $fb = '';   // '-' e '?' da planilha = sem fabricante
        $eq[$k]['filtros'][] = ['subconjunto' => $a['subconjunto'], 'subconjunto_rotulo' => $a['subconjuntoRotulo'], 'posicao' => $a['posicao'],
            'codigo' => $a['codigoOriginal'], 'codigo_norm' => $a['codigoNorm'], 'fabricante' => $fb,
            'status' => $a['status'], 'alerta' => $a['alerta']];
        if ($fb !== '') $fabr[$fb] = true;
        $sub[$a['subconjunto']] = $a['subconjuntoRotulo'];
    }
    foreach (($F['equipamentos'] ?? []) as $e) { $k = bib_chave($e['codigo']); if (!isset($eq[$k])) $eq[$k] = ['chave' => $k, 'codigo' => $e['codigo'], 'ordem' => 1000 + count($eq), 'sistemas' => [], 'filtros' => []]; }
    uasort($eq, fn($a, $b) => strnatcasecmp($a['codigo'], $b['codigo']));
    ksort($fabr);
    return ['categorias' => $cats, 'equipamentos' => array_values($eq), 'fabricantes' => array_keys($fabr),
        'subconjuntos' => array_map(fn($k, $v) => ['id' => $k, 'nome' => $v], array_keys($sub), array_values($sub)),
        'fonte' => ['oleos' => ($L['documento']['titulo'] ?? ''), 'filtros' => ($F['documento']['arquivo'] ?? '')]];
}
