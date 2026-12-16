<?php
/** Recebimento Drilling — v3.78.1: documentos do ZIP do WhatsApp (NF-e, CT-e, boleto) classificados pelo CONTEÚDO, não pelo nome. */
if (!defined('DATA_DIR')) { http_response_code(403); exit; }
require_once __DIR__ . '/nfmail_lib.php';
require_once __DIR__ . '/rastreios_lib.php';
require_once __DIR__ . '/pdf_texto_lib.php';
const WAD_BOLETOS = DATA_DIR . '/boletos.json';
const WAD_MAX_ARQ = 12 * 1024 * 1024;

function wad_boletos_read(): array {
    $j = is_file(WAD_BOLETOS) ? json_decode((string)@file_get_contents(WAD_BOLETOS), true) : null;
    if (is_file(WAD_BOLETOS) && !is_array($j)) throw new RuntimeException('Falha ao ler data/boletos.json — arquivo preservado.');
    return ($j ?: []) + ['boletos' => []];
}
function wad_boletos_write(array $d): void {
    $tmp = WAD_BOLETOS . '.tmp';
    if (@file_put_contents($tmp, json_encode($d, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), LOCK_EX) === false || !@rename($tmp, WAD_BOLETOS))
        throw new RuntimeException('Não foi possível gravar os boletos.');
    @chmod(WAD_BOLETOS, 0640);
}

/** Remetente e data de cada arquivo, lidos das linhas do chat exportado (formatos Android e iOS). */
function wad_chat_meta(array $textos): array {
    $m = [];
    foreach ($textos as $t) foreach (preg_split('/\R/u', (string)$t) as $ln) {
        if (!preg_match('/^\[?(\d{1,2}\/\d{1,2}\/\d{2,4})[,\s]+(\d{1,2}:\d{2})(?::\d{2})?\]?\s*[-–]?\s*([^:]{1,60}):\s*(.*)$/u', $ln, $r)) continue;
        if (!preg_match('/([\w\-. ()\x{00C0}-\x{017F}]+\.(?:pdf|xml|zip|jpe?g|png))/iu', $r[4], $f)) continue;
        $p = explode('/', $r[1]); $a = strlen($p[2]) === 2 ? '20' . $p[2] : $p[2];
        $m[mb_strtolower(trim($f[1]))] = ['remetente' => trim($r[3]), 'data' => sprintf('%04d-%02d-%02d', $a, $p[1], $p[0]) . ' ' . $r[2]];
    }
    return $m;
}

/** Texto do PDF: pdftotext quando o servidor tem; senão o leitor nativo em PHP (o mesmo da importação de pedidos). */
function wad_texto_pdf(string $bin): string {
    if (strncmp($bin, '%PDF', 4) !== 0) return '';
    $t = rtr_texto_pdf($bin); if (strlen(trim($t)) >= 40) return $t;
    try { $l = wa_pdf_extract($bin); if ($l) { $n = implode("\n", array_column($l, 'line')); if (strlen(trim($n)) > strlen(trim($t))) return $n; } } catch (Throwable $e) {}
    try { $g = ptx_texto($bin); if (strlen(trim($g)) > strlen(trim($t))) return $g; } catch (Throwable $e) {}
    return $t;
}

function wad_linha_boleto(string $t): string {
    if (preg_match('/(\d{5}[.\s]?\d{5})\s+(\d{5}[.\s]?\d{6})\s+(\d{5}[.\s]?\d{6})\s+(\d)\s+(\d{14})/', $t, $m)) {
        $l = preg_replace('/\D/', '', $m[1] . $m[2] . $m[3] . $m[4] . $m[5]); if (strlen($l) === 47) return $l;
    }
    if (preg_match('/(\d{11}\s?-?\s?\d)\s+(\d{11}\s?-?\s?\d)\s+(\d{11}\s?-?\s?\d)\s+(\d{11}\s?-?\s?\d)/', $t, $m)) {
        $l = preg_replace('/\D/', '', $m[1] . $m[2] . $m[3] . $m[4]); if (strlen($l) === 48) return $l;
    }
    return '';
}
function wad_mod10(string $n): int { $s = 0; $p = 2; for ($i = strlen($n) - 1; $i >= 0; $i--) { $x = (int)$n[$i] * $p; $s += intdiv($x, 10) + $x % 10; $p = $p === 2 ? 1 : 2; } return (10 - $s % 10) % 10; }
/** Confere os dígitos verificadores dos 3 campos do boleto bancário (47). Convênio (48) não é conferido. */
function wad_linha_valida(string $l): bool {
    if (strlen($l) !== 47) return true;
    return wad_mod10(substr($l, 0, 9)) === (int)$l[9] && wad_mod10(substr($l, 10, 10)) === (int)$l[20] && wad_mod10(substr($l, 21, 10)) === (int)$l[31];
}
function wad_boleto_dados(string $t, string $linha): array {
    $o = ['linha' => $linha, 'valor' => 0.0, 'vencimento' => '', 'beneficiario' => '', 'cnpj' => '', 'nf' => '', 'banco' => substr($linha, 0, 3), 'linha_ok' => wad_linha_valida($linha)];
    if (strlen($linha) === 47) {
        $o['valor'] = (int)substr($linha, 37, 10) / 100;
        $fator = (int)substr($linha, 33, 4);
        if ($fator > 0) {
            $a = strtotime('1997-10-07 +' . $fator . ' days'); $b = strtotime('1997-10-07 +' . ($fator + 9000) . ' days');
            $o['vencimento'] = date('Y-m-d', abs($a - time()) <= abs($b - time()) ? $a : $b);
        }
    } elseif (strlen($linha) === 48 && in_array($linha[2], ['6', '7'], true)) $o['valor'] = (int)substr($linha, 4, 11) / 100;
    if (preg_match('#Vencimento\D{0,40}(\d{2})/(\d{2})/(\d{4})#iu', $t, $m)) $o['vencimento'] = "$m[3]-$m[2]-$m[1]";
    if (preg_match('/(?:Benefici[aá]rio|Cedente)\s*:?\s*\n?\s*([^\n]{3,80}?)(?:\s{2,}|\n|\s+CNPJ|\s+CPF|$)/iu', $t, $m)) $o['beneficiario'] = trim(preg_replace('/\s*[-–]?\s*\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}.*/', '', $m[1]));
    if (preg_match('#\d{2}\.\d{3}\.\d{3}/\d{4}-\d{2}#', $t, $m)) $o['cnpj'] = preg_replace('/\D/', '', $m[0]);
    if (preg_match('/(?:\bNF-?e?\b|Nota\s+Fiscal|N[ºo°]\s*NF|Doc(?:umento)?\.?\s*(?:Fiscal)?)\s*[:nº°.]*\s*0*(\d{3,9})\b/iu', $t, $m)) $o['nf'] = $m[1];
    return $o;
}

/** Classifica um arquivo pelo conteúdo. Retorna ['tipo' => nfe|cte|cte_xml|boleto|pc|sem_texto|outro|ignorado, 'info' => resumo]. */
function wad_classificar(string $nome, string $bin): array {
    $ext = strtolower(pathinfo($nome, PATHINFO_EXTENSION));
    if (in_array($ext, ['opus', 'mp3', 'm4a', 'aac', 'ogg', 'vcf', 'mp4', '3gp', 'docx', 'doc', 'txt', 'webp', 'gif'], true)) return ['tipo' => 'ignorado', 'info' => strtoupper($ext)];
    if ($ext === 'xml') {
        $h = substr($bin, 0, 6000);
        if (preg_match('/<(?:\w+:)?cteProc\b|<(?:\w+:)?CTe\b/', $h)) return ['tipo' => 'cte_xml', 'info' => 'CT-e (XML)'];
        if (preg_match('/<(?:\w+:)?(nfeProc|NFe|procEventoNFe)\b/', $h)) return ['tipo' => 'nfe', 'info' => 'NF-e (XML)'];
        return ['tipo' => 'outro', 'info' => 'XML desconhecido'];
    }
    if (!in_array($ext, ['pdf', 'jpg', 'jpeg', 'png'], true)) return ['tipo' => 'ignorado', 'info' => strtoupper($ext ?: 'sem extensão')];
    if ($ext !== 'pdf' || strncmp($bin, '%PDF', 4) !== 0) return ['tipo' => 'sem_texto', 'info' => 'imagem'];
    $t = wad_texto_pdf($bin);
    if (strlen(trim($t)) < 40) return ['tipo' => 'sem_texto', 'info' => 'PDF sem texto (digitalizado)'];
    if (preg_match('/PEDIDO\s+DE\s+COMPRA/iu', $t)) return ['tipo' => 'pc', 'info' => 'Pedido de compra'];
    if (preg_match('/DACTE|CONHECIMENTO\s+DE\s+TRANSPORTE|CT-?e\b/iu', $t)) return ['tipo' => 'cte', 'info' => 'CT-e (DACTE)'];
    $linha = wad_linha_boleto($t);
    if ($linha !== '' && !preg_match('/DANFE/iu', $t)) return ['tipo' => 'boleto', 'info' => 'Boleto', 'boleto' => wad_boleto_dados($t, $linha)];
    if (preg_match('/DANFE|DOCUMENTO\s+AUXILIAR\s+DA\s+NOTA/iu', $t) || preg_match('/\b\d{4}\s?\d{4}\s?\d{4}\s?\d{4}\s?\d{4}\s?\d{4}\s?\d{4}\s?\d{4}\s?\d{4}\s?\d{4}\s?\d{4}\b/', $t) && preg_match('/NOTA\s+FISCAL/iu', $t)) return ['tipo' => 'nfe', 'info' => 'NF-e (DANFE)'];
    if ($linha !== '') return ['tipo' => 'boleto', 'info' => 'Boleto', 'boleto' => wad_boleto_dados($t, $linha)];
    if (preg_match('/^(PC|PEDIDO)[\s_-]*\d+/iu', $nome)) return ['tipo' => 'pc', 'info' => 'Pedido de compra (pelo nome)'];
    return ['tipo' => 'outro', 'info' => 'Documento não reconhecido'];
}

/** Analisa o ZIP: grava os arquivos de interesse em $dir/<token>/ e devolve a lista para revisão. */
function wad_entries(string $path, &$outros = null): array {
    if (!class_exists('ZipArchive')) throw new RuntimeException('Extensão ZipArchive indisponível no servidor.');
    $z = new ZipArchive(); if ($z->open($path, ZipArchive::RDONLY) !== true) throw new RuntimeException('O arquivo não é uma exportação ZIP válida.');
    $out = []; $outros = ['imagem' => 0, 'outros' => 0]; $total = 0;
    for ($i = 0; $i < min($z->numFiles, 50000); $i++) {
        $st = $z->statIndex($i); if (!$st || str_ends_with((string)$st['name'], '/') || str_contains((string)$st['name'], "\0")) continue;
        $nm = (string)$st['name']; $ext = strtolower(pathinfo($nm, PATHINFO_EXTENSION));
        if (in_array($ext, ['jpg', 'jpeg', 'png'], true)) { $outros['imagem']++; continue; }
        if (!in_array($ext, ['txt', 'pdf', 'xml'], true)) { $outros['outros']++; continue; }
        if ($st['size'] > 30 * 1048576) continue;
        $total += $st['size']; if ($total > 600 * 1048576) { $z->close(); throw new RuntimeException('Os arquivos dentro do ZIP passam de 600 MB descompactados.'); }
        $b = $z->getFromIndex($i); if (is_string($b)) $out[] = ['name' => $nm, 'bytes' => $b];
    }
    $z->close(); return $out;
}
function wad_analisar(string $zipPath, string $dir): array {
    $entries = wad_entries($zipPath, $outrosNomes);
    $textos = []; foreach ($entries as $e) if (preg_match('/\.txt$/i', $e['name'])) $textos[] = $e['bytes'];
    $meta = wad_chat_meta($textos);
    $docs = []; $cont = ['nfe' => 0, 'cte' => 0, 'boleto' => 0, 'pc' => 0, 'sem_texto' => 0, 'outro' => 0, 'ignorado' => 0];
    $vistos = []; $dup = 0;
    foreach ($entries as $e) {
        $b = basename(str_replace('\\', '/', $e['name'])); $bin = $e['bytes'];
        if (strlen($bin) > WAD_MAX_ARQ) { $cont['outro']++; continue; }
        $sh = sha1($bin); if (isset($vistos[$sh])) { $dup++; continue; } $vistos[$sh] = true;
        $c = wad_classificar($b, $bin); $cont[$c['tipo']] = ($cont[$c['tipo']] ?? 0) + 1;
        if (!in_array($c['tipo'], ['nfe', 'cte', 'cte_xml', 'boleto', 'sem_texto', 'outro'], true)) continue;
        $m = $meta[mb_strtolower($b)] ?? ['remetente' => '', 'data' => ''];
        $id = substr($sh, 0, 16);
        $docs[] = ['id' => $id, 'nome' => $b, 'tipo' => $c['tipo'], 'info' => $c['info'], 'boleto' => $c['boleto'] ?? null, 'remetente' => $m['remetente'], 'data' => $m['data'], 'bytes' => strlen($bin), '_bin' => $bin];
    }
    $cont['imagem'] = $outrosNomes['imagem']; $cont['ignorado'] += $outrosNomes['outros'];
    return ['docs' => $docs, 'contagem' => $cont, 'duplicados' => $dup, 'arquivos' => count($entries)];
}

/** Leitor genérico de DACTE (qualquer transportadora) quando o leitor padrão de Rastreios não reconhece o layout. */
function wad_cte_generico(string $bin, string $nomeArq = ''): array {
    $t = wad_texto_pdf($bin); if ($t === '') throw new RuntimeException('DACTE sem texto legível.');
    $o = ['fornecedor' => '', 'produto' => '', 'transportadora' => '', 'codigo' => '', 'data_envio' => '', 'obs' => ''];
    if (preg_match('/^\s*([^\n]{4,80}?)\s{2,}DACTE/mu', $t, $m)) $o['transportadora'] = trim($m[1]);
    if (preg_match('/N[ÚU]MERO[^\n]*\n[^\n]*?\b5[0-9]\s+\d+\s+(\d{1,9})\b[^\n]*?(\d{2})\/(\d{2})\/(\d{4})/u', $t, $m)) { $o['codigo'] = ltrim($m[1], '0'); $o['data_envio'] = "$m[4]-$m[3]-$m[2]"; }
    if (preg_match('/REMETENTE\s*:\s*(.+?)(?:\s{2,}|\n)/u', $t, $m)) { $o['fornecedor'] = trim($m[1]); if (preg_match('/REMETENTE\s*:[^\n]*\n([A-Z][^\n]{1,40}?)\s{2,}/u', $t, $m2) && !preg_match('/CNPJ|MUNIC|ENDERE/u', $m2[1])) $o['fornecedor'] .= ' ' . trim($m2[1]); }
    $nfs = []; if (preg_match_all('/\b(\d{44})\b/', $t, $m)) foreach ($m[1] as $k) if (substr($k, 20, 2) === '55') $nfs[] = ltrim(substr($k, 25, 9), '0');
    $nfs = array_values(array_unique($nfs));
    // número pela chave de acesso do CT-e (44 dígitos, modelo 57): no texto ou no nome do arquivo (DACTE_<chave>.pdf)
    $ck = ''; $flat = preg_replace('/\s+/', '', $t);
    if (preg_match_all('/(?<!\d)(\d{44})(?!\d)/', $flat . ' ' . $nomeArq . ' ' . preg_replace('/\D+/', ' ', $nomeArq), $cm)) foreach ($cm[1] as $k) if (substr($k, 20, 2) === '57') { $ck = $k; break; }
    if ($ck === '' && preg_match('/(\d{44})/', preg_replace('/\D/', '', $nomeArq), $mm) && substr($mm[1], 20, 2) === '57') $ck = $mm[1];
    if ($o['codigo'] === '' && $ck !== '') $o['codigo'] = ltrim(substr($ck, 25, 9), '0');
    if ($o['transportadora'] === '' && preg_match('/\b([A-ZÀ-Ú][A-ZÀ-Ú0-9 .&-]{3,40}?)\s*(?:TIPO DE CT|DACTE)/u', $t, $mt)) $o['transportadora'] = trim($mt[1]);
    if ($o['transportadora'] === '' && $ck !== '') $o['transportadora'] = 'CNPJ ' . substr($ck, 6, 14);
    foreach (['fornecedor', 'transportadora'] as $f) if (!preg_match('/^[A-ZÀ-Ú0-9 .&\/-]{3,45}$/u', $o[$f]) || (!str_contains($o[$f], ' ') && mb_strlen($o[$f]) > 14)) $o[$f] = '';   // texto embaralhado (sem pdftotext): melhor em branco do que lixo
    if ($o['transportadora'] === '' && $ck !== '') $o['transportadora'] = 'CNPJ ' . substr($ck, 6, 14);
    if ($o['fornecedor'] === '') $o['fornecedor'] = 'Conferir no CT-e';
    if ($o['codigo'] === '') throw new RuntimeException('não identifiquei o número do CT-e.');
    $fr = preg_match('/FRETE TOTAL:\s*R\$\s*([\d.]+,\d{2})/u', $t, $m) ? $m[1] : '';
    $o['produto'] = $nfs ? 'Mercadoria (NF ' . implode(', ', $nfs) . ')' : 'Mercadoria conforme CT-e';
    $o['obs'] = 'CT-e ' . $o['codigo'] . ($fr !== '' ? ' · frete R$ ' . $fr : '');
    return $o;
}

function wad_mime(array $doc, string $bin): string {
    $b = 'wa' . bin2hex(random_bytes(8)); $nome = preg_replace('/[^\w.\- ]/u', '_', $doc['nome']);
    $tipo = preg_match('/\.xml$/i', $nome) ? 'application/xml' : 'application/pdf';
    $dt = $doc['data'] !== '' ? date('r', strtotime($doc['data'])) : date('r');
    return "From: WhatsApp <whatsapp@importacao.local>\r\nSubject: WhatsApp " . ($doc['remetente'] !== '' ? '(' . preg_replace('/[\r\n]/', ' ', $doc['remetente']) . ') ' : '') . $nome . "\r\nDate: $dt\r\nMessage-ID: <wa-" . sha1($bin) . "@whatsapp.local>\r\nMIME-Version: 1.0\r\n"
        . "Content-Type: multipart/mixed; boundary=\"$b\"\r\n\r\n--$b\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nRecebido pelo WhatsApp" . ($doc['remetente'] !== '' ? ' de ' . $doc['remetente'] : '') . ".\r\n"
        . "--$b\r\nContent-Type: $tipo; name=\"$nome\"\r\nContent-Transfer-Encoding: base64\r\nContent-Disposition: attachment; filename=\"$nome\"\r\n\r\n" . chunk_split(base64_encode($bin)) . "\r\n--$b--\r\n";
}

/** Vincula boleto à NF da Caixa de NFs: mesmo CNPJ do emitente e (nº da NF ou valor igual). */
function wad_vincular(array $bo, array $notas): array {
    $cn = (string)($bo['cnpj'] ?? ''); if ($cn === '') return ['nf_id' => '', 'nf_numero' => '', 'grau' => ''];
    $nfn = (int)($bo['nf'] ?? 0); $melhor = ['nf_id' => '', 'nf_numero' => '', 'grau' => ''];
    foreach ($notas as $n) {
        if (!empty($n['cancelada']) || (string)($n['emitente_cnpj'] ?? '') === '' || substr((string)$n['emitente_cnpj'], 0, 8) !== substr($cn, 0, 8)) continue;
        if ($nfn > 0 && (int)$n['numero'] === $nfn) return ['nf_id' => $n['id'], 'nf_numero' => (string)$n['numero'], 'grau' => 'forte'];
        if ($bo['valor'] > 0 && abs((float)$n['valor'] - (float)$bo['valor']) < 0.02 && $melhor['grau'] === '') $melhor = ['nf_id' => $n['id'], 'nf_numero' => (string)$n['numero'], 'grau' => 'provável'];
    }
    return $melhor;
}

/** Grava os documentos escolhidos. $docs vem de wad_analisar (com _bin); $sel = ids marcados. */
function wad_confirmar(array $docs, array $sel, string $user): array {
    $r = ['nfe' => 0, 'nfe_repetida' => 0, 'cte' => 0, 'cte_repetido' => 0, 'boleto' => 0, 'boleto_repetido' => 0, 'erros' => []];
    $sel = array_flip($sel);
    foreach ($docs as $doc) {
        if (!isset($sel[$doc['id']])) continue;
        $bin = $doc['_bin']; $t = $doc['tipo'];
        try {
            if ($t === 'nfe' || $t === 'cte_xml') {
                nfm_with_lock(function () use ($doc, $bin, &$r) {
                    $d = nfm_read(); $p = nfm_processar($d, wad_mime($doc, $bin), nfm_pcs_indice(), 0, []); nfm_write($d);
                    if (!empty($p['repetido'])) $r['nfe_repetida']++; elseif ($p['sem_nf']) $r['erros'][] = $doc['nome'] . ': não consegui extrair dados da NF'; else $r['nfe']++;
                });
            } elseif ($t === 'cte') {
                $GLOBALS['RD_SIDE_EFFECT'] = true;
                try {
                    try { $l = rtr_ler_dacte($bin); }
                    catch (Throwable $e0) {
                        $g = wad_cte_generico($bin, $doc['nome']); $dupg = '';
                        foreach (rtr_read()['rastreios'] as $x) if (empty($x['excluido']) && strcasecmp((string)$x['codigo'], $g['codigo']) === 0 && strcasecmp((string)$x['transportadora'], rtr_transportadora($g['transportadora'])) === 0) { $dupg = $x['id']; break; }
                        $l = ['pre' => $g, 'duplicado' => $dupg];
                    }
                    if ($l['duplicado'] !== '') { $r['cte_repetido']++; }
                    else {
                        $pre = $l['pre']; if (($pre['data_envio'] ?? '') === '' && $doc['data'] !== '') $pre['data_envio'] = substr($doc['data'], 0, 10);
                        if (($pre['data_envio'] ?? '') === '') $pre['data_envio'] = date('Y-m-d');
                        $pre['obs'] = trim(($pre['obs'] ?? '') . ' · via WhatsApp' . ($doc['remetente'] !== '' ? ' (' . $doc['remetente'] . ')' : ''));
                        rtr_with_lock(function () use ($pre, $user) { $d = rtr_read(); rtr_salvar($d, $pre, $user); rtr_write($d); });
                        $r['cte']++;
                    }
                } finally { unset($GLOBALS['RD_SIDE_EFFECT']); }
            } elseif ($t === 'boleto' && is_array($doc['boleto'])) {
                $bo = $doc['boleto']; $id = 'BOL-' . substr(sha1($bo['linha']), 0, 12);
                $d = wad_boletos_read();
                if (isset($d['boletos'][$id])) { $r['boleto_repetido']++; continue; }
                $d['boletos'][$id] = $bo + ['id' => $id, 'arquivo' => $doc['nome'], 'remetente' => $doc['remetente'], 'recebido_chat' => $doc['data'], 'importado_em' => date('c'), 'importado_por' => $user, 'pago' => false];
                wad_boletos_write($d); $r['boleto']++;
            }
        } catch (Throwable $e) { $r['erros'][] = $doc['nome'] . ': ' . $e->getMessage(); }
    }
    return $r;
}

function wad_lista_boletos(): array {
    $d = wad_boletos_read(); $nf = nfm_read()['notas']; $hoje = date('Y-m-d'); $out = [];
    foreach ($d['boletos'] as $b) {
        $v = wad_vincular($b, $nf); $b += $v; $b['vencido'] = !$b['pago'] && $b['vencimento'] !== '' && $b['vencimento'] < $hoje;
        $b['dias'] = $b['vencimento'] !== '' ? (int)round((strtotime($b['vencimento']) - strtotime($hoje)) / 86400) : null;
        $out[] = $b;
    }
    usort($out, fn($a, $b) => [$a['pago'], $a['vencimento'] ?: '9999'] <=> [$b['pago'], $b['vencimento'] ?: '9999']);
    return $out;
}
