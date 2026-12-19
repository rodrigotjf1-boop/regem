import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { chaveSegredosDisponivel, cifrar } from '../../common/cifra-segredo';
import { CertificadoInvalido, lerCertificadoA1, problemasDoCertificado } from '../fiscal/certificado';
import { DistCtx } from '../distribuicao/distribuicao.guard';
import { inserirAuditoriaDaDistribuicao } from '../distribuicao/distribuicao-auditoria';
import { situacaoDoCertificadoDaDms } from './certificado-da-dms';
import { faltasDoEvento, lerDadosDaAdmissao } from './esocial-dados';
import { envioNaTela, EsocialEnvioService } from './esocial-envio.service';
import { traduzirOcorrencias } from './esocial-ocorrencias';
import { EVENTOS, Evento } from './esocial-xml';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O eSOCIAL NO CONSOLE DA DMS (aba "eSocial", Diretoria; frente 2 da contratação, mig 585). É da DISTRIBUIÇÃO: o e-CNPJ A1
// da DMS (enviado aqui, conferido, guardado CIFRADO e nunca devolvido — só o público: CNPJ, titular, validade), a lista das
// empresas que avisaram a procuração ("Conferi a procuração") e o teste na produção restrita de uma empresa (um S-2190 de
// verdade com `tpAmb=2`, de uma admissão dela, pelo mesmo serviço do envio). Toda ação grava a auditoria da distribuição na
// transação do efeito (V128).

const linhas = (r: any): any[] => (Array.isArray(r) ? r : (r?.rows ?? []));
const iso = (v: any): string | null => (v ? new Date(v).toISOString() : null);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** O `.pfx` de um A1 tem poucos KB; 64 KB em base64 é folga de sobra (conferido ANTES de decodificar). */
const BASE64_MAX = 90_000;

@Injectable()
export class EsocialConsoleService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly envio: EsocialEnvioService,
  ) {}

  async visao() {
    const certificado = await situacaoDoCertificadoDaDms(this.db);
    const empresas = linhas(
      await this.db.execute(sql`
        select e.tenant_id, emp.nome, e.envio_ligado, e.procuracao_informada_em, e.procuracao_conferida_em,
               e.procuracao_conferida_por, e.teste_restrita_em, e.teste_restrita_recibo, e.teste_restrita_por,
               (select t.situacao from esocial_envio t
                 where t.tenant_id = e.tenant_id and t.ambiente = 'restrita'
                 order by t.created_at desc limit 1) as ultimo_teste
          from esocial_empresa e
          join empresa emp on emp.id = e.tenant_id
         where e.procuracao_informada_em is not null
         order by (e.procuracao_conferida_em is null) desc, e.procuracao_informada_em desc
         limit 200`),
    ).map((x) => ({
      tenantId: String(x.tenant_id),
      nome: String(x.nome),
      envioLigado: x.envio_ligado === true,
      procuracaoInformadaEm: iso(x.procuracao_informada_em),
      procuracaoConferidaEm: iso(x.procuracao_conferida_em),
      procuracaoConferidaPor: x.procuracao_conferida_por ?? null,
      testeRestritaEm: iso(x.teste_restrita_em),
      testeRestritaRecibo: x.teste_restrita_recibo ?? null,
      testeRestritaPor: x.teste_restrita_por ?? null,
      ultimoTeste: x.ultimo_teste ?? null,
    }));
    // As recusas que são do lado da DMS (o formato, a assinatura, a chamada recusada) dos últimos 30 dias — sem dado da pessoa.
    const recusas = linhas(
      await this.db.execute(sql`
        select v.id, v.tenant_id, emp.nome as empresa, v.evento, v.ambiente, v.respondido_em, v.ocorrencias
          from esocial_envio v
          join empresa emp on emp.id = v.tenant_id
         where v.situacao = 'recusado' and v.origem = 'regem' and v.respondido_em > clock_timestamp() - interval '30 days'
         order by v.respondido_em desc
         limit 200`),
    )
      .map((x) => ({ x, t: traduzirOcorrencias(x.ocorrencias, { nome: 'a pessoa', loja: 'loja' }) }))
      .filter(({ t }) => t.motivo === 'formato' || t.motivo === 'certificado')
      .slice(0, 50)
      .map(({ x, t }) => ({
        id: String(x.id),
        tenantId: String(x.tenant_id),
        empresa: String(x.empresa),
        evento: x.evento as Evento,
        ambiente: x.ambiente,
        quando: iso(x.respondido_em),
        motivo: t.titulo,
        codigos: (Array.isArray(x.ocorrencias) ? x.ocorrencias : []).map((o: any) => String(o.codigo)).slice(0, 10),
      }));
    return { certificado, empresas, recusas, chaveDeSegredos: chaveSegredosDisponivel() };
  }

  /** Envia o e-CNPJ A1 da DMS: conferido, gravado cifrado e NUNCA devolvido. */
  async enviarCertificado(u: DistCtx, dto: any, ip: string | null) {
    if (!dto || typeof dto !== 'object' || Array.isArray(dto)) throw new BadRequestException('Corpo inválido.');
    const sobra = Object.keys(dto).filter((k) => k !== 'arquivoBase64' && k !== 'senha');
    if (sobra.length) throw new BadRequestException(`Campo não aceito: ${sobra.join(', ')}.`);
    const b64 = typeof dto.arquivoBase64 === 'string' ? dto.arquivoBase64.replace(/\s+/g, '') : '';
    if (!b64 || b64.length > BASE64_MAX || !/^[A-Za-z0-9+/]+={0,2}$/.test(b64))
      throw new BadRequestException('Envie o arquivo .pfx do e-CNPJ A1 (até 64 KB).');
    const senha = typeof dto.senha === 'string' ? dto.senha : '';
    if (!senha || senha.length > 200) throw new BadRequestException('Informe a senha do certificado.');
    if (!chaveSegredosDisponivel())
      throw new ServiceUnavailableException('A chave de segredos do servidor não está configurada: o certificado não pode ser guardado.');
    const pfx = Buffer.from(b64, 'base64');
    let a1;
    try {
      a1 = lerCertificadoA1(pfx, senha);
    } catch (e) {
      if (e instanceof CertificadoInvalido) throw new BadRequestException(e.message);
      throw new BadRequestException('O arquivo não abriu como um certificado A1 (.pfx).');
    }
    const problemas = problemasDoCertificado(a1, null);
    if (problemas.length) throw new BadRequestException(problemas.join(' '));
    await this.db.transaction(async (tx: any) => {
      await tx.execute(sql`
        insert into esocial_certificado_dms (id, pfx_cifrado, senha_cifrada, cnpj, titular, valido_de, valido_ate, enviado_por, enviado_em)
        values (1, ${cifrar(pfx)}, ${cifrar(senha)}, ${a1.cnpj}, ${a1.titular.slice(0, 200)}, ${a1.validoDe.toISOString()}::timestamptz,
                ${a1.validoAte.toISOString()}::timestamptz, ${u.nome}, clock_timestamp())
        on conflict (id) do update
           set pfx_cifrado = excluded.pfx_cifrado, senha_cifrada = excluded.senha_cifrada, cnpj = excluded.cnpj,
               titular = excluded.titular, valido_de = excluded.valido_de, valido_ate = excluded.valido_ate,
               enviado_por = excluded.enviado_por, enviado_em = excluded.enviado_em`);
      await inserirAuditoriaDaDistribuicao(tx, u, 'esocial_certificado', 'dms', { cnpj: a1.cnpj, validoAte: a1.validoAte.toISOString() }, ip);
    });
    return situacaoDoCertificadoDaDms(this.db);
  }

  /** "Conferi a procuração": só depois de a empresa avisar que deu. */
  async conferirProcuracao(u: DistCtx, tenantId: string, ip: string | null) {
    if (!UUID.test(String(tenantId))) throw new NotFoundException('Empresa não encontrada.');
    await this.db.transaction(async (tx: any) => {
      const r = linhas(
        await tx.execute(sql`
          update esocial_empresa set procuracao_conferida_em = clock_timestamp(), procuracao_conferida_por = ${u.nome}
           where tenant_id = ${tenantId}::uuid and procuracao_informada_em is not null and procuracao_conferida_em is null
          returning tenant_id`),
      );
      if (!r.length) {
        const ja = linhas(
          await tx.execute(sql`select procuracao_informada_em, procuracao_conferida_em from esocial_empresa where tenant_id = ${tenantId}::uuid`),
        )[0];
        if (!ja || !ja.procuracao_informada_em)
          throw new ConflictException('A empresa ainda não avisou que deu a procuração no e-CAC.');
        return; // já conferida: a repetição não muda nada
      }
      await inserirAuditoriaDaDistribuicao(tx, u, 'esocial_procuracao_conferida', tenantId, {}, ip);
    });
    return this.visao();
  }

  /** As admissões de uma empresa que servem ao teste (só o primeiro nome, a função e o que falta para o S-2190). */
  async admissoesParaTeste(tenantId: string) {
    if (!UUID.test(String(tenantId))) throw new NotFoundException('Empresa não encontrada.');
    const ids = linhas(
      await this.db.execute(sql`
        select id from admissao where tenant_id = ${tenantId}::uuid and situacao <> 'encerrada'
         order by created_at desc limit 30`),
    );
    const lista: Array<{ admissaoId: string; primeiroNome: string; funcaoNome: string; faltasS2190: string[]; faltasS2200: string[] }> = [];
    for (const x of ids) {
      const d = await lerDadosDaAdmissao(this.db, tenantId, String(x.id), null);
      if (!d) continue;
      lista.push({
        admissaoId: d.admissaoId,
        primeiroNome: d.primeiroNome,
        funcaoNome: d.funcaoNome,
        faltasS2190: faltasDoEvento(d, 'S-2190'),
        faltasS2200: faltasDoEvento(d, 'S-2200'),
      });
    }
    return lista;
  }

  /** O teste na produção restrita (tpAmb=2): só com a procuração conferida. O resultado chega pela consulta. */
  async testeNaRestrita(u: DistCtx, tenantId: string, dto: any, ip: string | null) {
    if (!UUID.test(String(tenantId))) throw new NotFoundException('Empresa não encontrada.');
    if (!dto || typeof dto !== 'object' || Array.isArray(dto)) throw new BadRequestException('Corpo inválido.');
    const sobra = Object.keys(dto).filter((k) => k !== 'admissaoId' && k !== 'evento');
    if (sobra.length) throw new BadRequestException(`Campo não aceito: ${sobra.join(', ')}.`);
    if (!UUID.test(String(dto.admissaoId))) throw new BadRequestException('Escolha a admissão do teste.');
    const evento: Evento = dto.evento === undefined ? 'S-2190' : dto.evento;
    if (!(EVENTOS as readonly string[]).includes(evento)) throw new BadRequestException('Evento inválido.');
    const emp = linhas(
      await this.db.execute(sql`select procuracao_conferida_em from esocial_empresa where tenant_id = ${tenantId}::uuid`),
    )[0];
    if (!emp?.procuracao_conferida_em) throw new ConflictException('Confira a procuração da empresa antes do teste.');
    const envio = await this.envio.enviar({
      tenantId,
      admissaoId: String(dto.admissaoId),
      unidade: null,
      evento,
      ambiente: 'restrita',
      ator: { id: null, nome: u.nome },
      exigirLigado: false,
      auditar: (tx, envioId) => inserirAuditoriaDaDistribuicao(tx, u, 'esocial_teste_restrita', tenantId, { evento, envioId }, ip),
    });
    return { envio: { ...envio, ocorrencias: envio.ocorrencias }, visao: await this.visao() };
  }

  /** Consulta agora o teste a confirmar da empresa. */
  async consultarTeste(tenantId: string) {
    if (!UUID.test(String(tenantId))) throw new NotFoundException('Empresa não encontrada.');
    const x = linhas(
      await this.db.execute(sql`
        select id from esocial_envio
         where tenant_id = ${tenantId}::uuid and ambiente = 'restrita' and situacao = 'a_confirmar' and lote_protocolo is not null
         order by created_at desc limit 1`),
    )[0];
    if (x) await this.envio.consultarPendentes({ tenantId, envioId: String(x.id) });
    const ultimo = linhas(
      await this.db.execute(sql`
        select * from esocial_envio where tenant_id = ${tenantId}::uuid and ambiente = 'restrita'
         order by created_at desc limit 1`),
    )[0];
    return { envio: ultimo ? envioNaTela(ultimo) : null, visao: await this.visao() };
  }
}
