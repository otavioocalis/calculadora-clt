// =========================================================================
// 1. PARÂMETROS CENTRALIZADOS (Fácil de atualizar anualmente sem mexer na UI)
// =========================================================================
const PARAMETROS_TRABALHISTAS = {
  aliquotaFgts: 0.08,
  faixasInss: [
    { limite: 1518.00, aliquota: 0.075 },
    { limite: 2793.88, aliquota: 0.09 },
    { limite: 4190.83, aliquota: 0.12 },
    { limite: 8157.41, aliquota: 0.14 }
  ],
  isencaoIrrf: 3036.00
};

// =========================================================================
// 2. FUNÇÕES PURAS DE CÁLCULO
// =========================================================================
function formatarMoeda(valor) {
  return valor.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function parseMoeda(texto) {
  const limpo = texto.replace(/[^\d,]/g, '').replace(',', '.');
  return parseFloat(limpo) || 0;
}

function calcularInssProgressivo(base) {
  if (base <= 0) return 0;
  let imposto = 0;
  let faixaAnterior = 0;

  for (const faixa of PARAMETROS_TRABALHISTAS.faixasInss) {
    if (base > faixaAnterior) {
      const baseFaixa = Math.min(base, faixa.limite) - faixaAnterior;
      imposto += baseFaixa * faixa.aliquota;
      faixaAnterior = faixa.limite;
    } else {
      break;
    }
  }
  return imposto;
}

function calcularIrrfSimplificado(baseTributavel, inss) {
  const baseLiquida = baseTributavel - inss;
  if (baseLiquida <= PARAMETROS_TRABALHISTAS.isencaoIrrf) return 0;
  return Math.max(0, (baseLiquida - PARAMETROS_TRABALHISTAS.isencaoIrrf) * 0.15);
}

function calcularRescisao(dados) {
  const { salario, admissaoStr, saidaStr, motivo, aviso, feriasVencidas } = dados;

  const dtAdmissao = new Date(admissaoStr + 'T00:00:00');
  const dtSaida = new Date(saidaStr + 'T00:00:00');

  if (dtSaida < dtAdmissao || salario <= 0) {
    return null;
  }

  const diffDias = Math.floor((dtSaida - dtAdmissao) / (1000 * 60 * 60 * 24));
  const mesesTotais = Math.max(1, Math.round(diffDias / 30.4375));
  const anosCompletos = Math.floor(diffDias / 365);

  const diaSaida = Math.min(30, dtSaida.getDate());
  const saldoSalario = (salario / 30) * diaSaida;

  const diasAviso = Math.min(90, 30 + anosCompletos * 3);
  let valorAvisoIndenizado = 0;
  let descontoAviso = 0;

  if (motivo === 'sem_justa_causa' && aviso === 'indenizado') {
    valorAvisoIndenizado = (salario / 30) * diasAviso;
  } else if (motivo === 'acordo' && aviso === 'indenizado') {
    valorAvisoIndenizado = ((salario / 30) * diasAviso) * 0.5;
  } else if (motivo === 'pedido_demissao' && aviso === 'nao_cumprido') {
    descontoAviso = salario;
  }

  const mesSaida = dtSaida.getMonth() + 1;
  const inicioAno = dtAdmissao.getFullYear() === dtSaida.getFullYear() ? dtAdmissao.getMonth() + 1 : 1;
  let avos13 = mesSaida - inicioAno + (diaSaida >= 15 ? 1 : 0);
  avos13 = Math.max(0, Math.min(12, avos13));
  const decimoTerceiro = (salario / 12) * avos13;

  const avosFerias = Math.max(1, (mesesTotais % 12) || 12);
  const feriasProporcionais = (salario / 12) * avosFerias;
  const tercoFeriasProp = feriasProporcionais / 3;

  const valorFeriasVencidas = feriasVencidas ? salario : 0;
  const tercoFeriasVencidas = feriasVencidas ? salario / 3 : 0;

  const inssSalario = calcularInssProgressivo(saldoSalario);
  const inss13 = calcularInssProgressivo(decimoTerceiro);
  const totalInss = inssSalario + inss13;
  const irrf = calcularIrrfSimplificado(saldoSalario, inssSalario);

  const totalProventos =
    saldoSalario +
    valorAvisoIndenizado +
    decimoTerceiro +
    feriasProporcionais +
    tercoFeriasProp +
    valorFeriasVencidas +
    tercoFeriasVencidas;

  const totalDescontos = totalInss + irrf + descontoAviso;
  const liquidoRescisao = Math.max(0, totalProventos - totalDescontos);

  const fgtsAcumulado = salario * PARAMETROS_TRABALHISTAS.aliquotaFgts * (mesesTotais + Math.floor(mesesTotais / 12));
  let percentualMulta = 0;
  if (motivo === 'sem_justa_causa') percentualMulta = 0.40;
  if (motivo === 'acordo') percentualMulta = 0.20;

  const multaFgts = fgtsAcumulado * percentualMulta;
  const fgtsTotal = fgtsAcumulado + multaFgts;

  return {
    saldoSalario,
    valorAvisoIndenizado,
    diasAviso,
    decimoTerceiro,
    avos13,
    feriasProporcionais,
    tercoFeriasProp,
    avosFerias,
    valorFeriasVencidas,
    tercoFeriasVencidas,
    totalInss,
    irrf,
    descontoAviso,
    liquidoRescisao,
    fgtsAcumulado,
    multaFgts,
    percentualMulta,
    fgtsTotal,
    saqueFgts: motivo === 'sem_justa_causa' ? 'Saque 100% liberado' : motivo === 'acordo' ? 'Saque de até 80%' : 'FGTS retido na conta',
    seguroDesemprego: motivo === 'sem_justa_causa' ? 'Elegível ao Seguro-Desemprego' : 'Sem direito ao Seguro-Desemprego'
  };
}

// =========================================================================
// 3. INTERFACE, CALCULADORA E MODAIS
// =========================================================================
const form = document.getElementById('rescisaoForm');
const salarioInput = document.getElementById('salario');
let ultimoResumoTexto = '';

salarioInput.addEventListener('input', (e) => {
  let v = e.target.value.replace(/\D/g, '');
  v = (parseInt(v || '0', 10) / 100).toFixed(2);
  e.target.value = v.replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.');
});

function atualizarTela() {
  const dados = {
    salario: parseMoeda(salarioInput.value),
    admissaoStr: document.getElementById('admissao').value,
    saidaStr: document.getElementById('saida').value,
    motivo: document.getElementById('motivo').value,
    aviso: document.getElementById('aviso').value,
    feriasVencidas: document.getElementById('feriasVencidas').checked
  };

  const res = calcularRescisao(dados);
  if (!res) return;

  document.getElementById('resLiquido').textContent = formatarMoeda(res.liquidoRescisao);
  document.getElementById('resFgtsTotal').textContent = formatarMoeda(res.fgtsTotal);
  document.getElementById('resFgtsSub').textContent =
    `Saldo ${formatarMoeda(res.fgtsAcumulado)} + Multa ${formatarMoeda(res.multaFgts)}`;

  const linhas = [
    { label: 'Saldo de salário', valor: res.saldoSalario, tipo: 'plus' },
    { label: `Aviso prévio indenizado (${res.diasAviso}d)`, valor: res.valorAvisoIndenizado, tipo: 'plus' },
    { label: `13º proporcional (${res.avos13}/12)`, valor: res.decimoTerceiro, tipo: 'plus' },
    { label: `Férias proporcionais (${res.avosFerias}/12) + 1/3`, valor: res.feriasProporcionais + res.tercoFeriasProp, tipo: 'plus' },
    { label: 'Férias vencidas + 1/3', valor: res.valorFeriasVencidas + res.tercoFeriasVencidas, tipo: 'plus' },
    { label: 'Desconto INSS estimado', valor: res.totalInss, tipo: 'minus' },
    { label: 'Desconto IRRF estimado', valor: res.irrf, tipo: 'minus' },
    { label: 'Aviso prévio não cumprido', valor: res.descontoAviso, tipo: 'minus' }
  ];

  const tbody = document.getElementById('tabelaVerbas');
  tbody.innerHTML = linhas
    .filter(item => item.valor > 0)
    .map(item => `
      <tr>
        <td>${item.label}</td>
        <td class="val ${item.tipo}">${item.tipo === 'minus' ? '− ' : '+ '}${formatarMoeda(item.valor)}</td>
      </tr>
    `).join('');

  document.getElementById('badgesDireitos').innerHTML = `
    <span class="badge">${res.saqueFgts}</span>
    <span class="badge">${res.seguroDesemprego}</span>
  `;

  ultimoResumoTexto =
    `Simulação Rescisão CLT:\n` +
    `• Líquido estimado: ${formatarMoeda(res.liquidoRescisao)}\n` +
    `• FGTS estimado: ${formatarMoeda(res.fgtsAcumulado)} | Multa: ${formatarMoeda(res.multaFgts)}\n` +
    `• Situação: ${res.saqueFgts} | ${res.seguroDesemprego}`;
}

form.addEventListener('submit', (e) => {
  e.preventDefault();
  atualizarTela();
});

form.addEventListener('change', atualizarTela);

document.getElementById('btnCopiar').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(ultimoResumoTexto);
    const btn = document.getElementById('btnCopiar');
    btn.textContent = 'Resumo copiado!';
    setTimeout(() => { btn.textContent = 'Copiar resumo'; }, 2000);
  } catch {
    alert(ultimoResumoTexto);
  }
});

// funcao nova
function zerarTela() {
  form.reset();
  salarioInput.value = '';
  document.getElementById('resLiquido').textContent = formatarMoeda(0);
  document.getElementById('resFgtsTotal').textContent = formatarMoeda(0);
  document.getElementById('resFgtsSub').textContent = 'Saldo R$ 0,00 + Multa R$ 0,00';
  document.getElementById('tabelaVerbas').innerHTML = '';
  document.getElementById('badgesDireitos').innerHTML = '';
  ultimoResumoTexto = '';
}

const btnLimpar = document.getElementById('btnLimpar');
btnLimpar.textContent = 'Limpar tudo';
btnLimpar.addEventListener('click', zerarTela);

window.addEventListener('DOMContentLoaded', () => {
  if (!sessionStorage.getItem('sessao_ativa')) {
    sessionStorage.setItem('sessao_ativa', '1');
  }
  zerarTela();
});

// Controle dos Modais
const modal = document.getElementById('infoModal');
const modalTitle = document.getElementById('modalTitle');
const modalBody = document.getElementById('modalBody');
const modalSectionLink = document.getElementById('modalSectionLink');

const conteudosModal = {
  privacidade: {
    titulo: 'Política de Privacidade',
    ancora: '#privacidade',
    html: `
      <h3>Simulações no navegador</h3>
      <p>Os dados digitados no simulador (salário, datas e tipo de rescisão) são calculados localmente no seu dispositivo e não são salvos em banco de dados próprio.</p>
      <h3>Cookies e Google AdSense</h3>
      <p>Este site pode utilizar cookies e tecnologias semelhantes para análise de audiência e exibição de anúncios via Google AdSense, conforme as políticas de publicidade do Google e a LGPD.</p>
    `
  },
  termos: {
    titulo: 'Termos de Uso e Aviso Legal',
    ancora: '#termos',
    html: `
      <h3>Caráter informativo e educativo</h3>
      <p>As estimativas exibidas servem como referência rápida e não substituem a conferência oficial do RH, contador, sindicato ou advogado trabalhista.</p>
      <h3>Variações do contrato</h3>
      <p>Convenções coletivas, horas extras, adicionais, faltas, pensão e tabelas vigentes podem alterar os valores finais pagos na rescisão.</p>
    `
  },
  sobre: {
    titulo: 'Sobre o GuiaCLT',
    ancora: '#sobre',
    html: `
      <p>Ferramenta gratuita criada para facilitar a leitura dos direitos trabalhistas, o cálculo de rescisão CLT e a estimativa de FGTS de forma direta e acessível.</p>
    `
  },
  contato: {
    titulo: 'Contato',
    ancora: '#contato',
    html: `
      <p>Para enviar dúvidas, sugestões ou reportar atualizações de regras trabalhistas, utilize: <strong>contato@guiaclt.exemplo.com.br</strong>.</p>
    `
  }
};

function abrirModal(chave) {
  const item = conteudosModal[chave];
  if (!item) return;
  modalTitle.textContent = item.titulo;
  modalBody.innerHTML = item.html;
  modalSectionLink.href = item.ancora;
  modal.classList.add('open');
}

function fecharModal() {
  modal.classList.remove('open');
}

document.querySelectorAll('[data-modal]').forEach((btn) => {
  btn.addEventListener('click', () => abrirModal(btn.dataset.modal));
});

document.getElementById('btnFecharModal').addEventListener('click', fecharModal);
document.getElementById('btnOkModal').addEventListener('click', fecharModal);
modalSectionLink.addEventListener('click', fecharModal);

modal.addEventListener('click', (e) => {
  if (e.target === modal) fecharModal();
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && modal.classList.contains('open')) fecharModal();
});

atualizarTela();