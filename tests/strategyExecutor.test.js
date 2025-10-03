/* eslint-env jest */

const StrategyExecutor = require('../src/strategyExecutor');
const { MCRError, ErrorCodes } = require('../src/errors');
const logger = require('../src/logger');

// Mock the logger to suppress output during tests and allow spying
jest.mock('../src/logger');

// Mock providers
const mockLlmProvider = {
  generate: jest.fn(),
};

const mockReasonerService = {
  executeQuery: jest.fn(),
};

describe('StrategyExecutor', () => {
  beforeEach(() => {
    // Reset mocks before each test
    jest.clearAllMocks();
    mockLlmProvider.generate.mockReset();
    mockReasonerService.executeQuery.mockReset();
  });

  describe('LF_To_Prolog Node', () => {
    const lfStrategy = {
      id: 'lf-test-strategy',
      name: 'LF Test Strategy',
      nodes: [
        {
          id: 'start',
          type: 'LLM_Call', // In a real scenario, this would generate the LF JSON
          prompt_text: { user: 'Generate LF' },
          output_variable: 'lf_json_object',
        },
        {
          id: 'lf_converter',
          type: 'LF_To_Prolog',
          input_variable: 'lf_json_object',
          output_variable: 'prolog_clauses',
        },
      ],
      edges: [{ from: 'start', to: 'lf_converter' }],
      result_variable: 'prolog_clauses',
    };

    test('should convert a simple LF fact to a Prolog fact', async () => {
      const lfFact = {
        type: 'fact',
        fact: {
          predicate: 'mortal',
          args: [{ type: 'atom', value: 'socrates' }],
        },
      };
      
      const strategy = JSON.parse(JSON.stringify(lfStrategy));
      strategy.nodes[0].output_variable = 'raw_lf';
      strategy.nodes.splice(1, 0, {
        id: 'parser',
        type: 'Parse_JSON',
        input_variable: 'raw_lf',
        output_variable: 'lf_json_object',
      });
      strategy.edges = [
       { from: 'start', to: 'parser' },
       { from: 'parser', to: 'lf_converter' },
      ];
      const executorWithParsing = new StrategyExecutor(strategy);
      
      mockLlmProvider.generate.mockResolvedValueOnce({ text: JSON.stringify(lfFact) });

      const result = await executorWithParsing.execute(mockLlmProvider, mockReasonerService, {});
      
      expect(result).toEqual(['mortal(socrates).']);
    });

    test('should convert an LF rule to a Prolog rule', async () => {
       const lfRule = {
         type: 'rule',
         head: { predicate: 'mortal', args: [{ type: 'variable', name: 'X' }] },
         body: [{ predicate: 'is_a', args: [{ type: 'variable', name: 'X' }, { type: 'atom', value: 'human' }] }],
       };
       const strategy = JSON.parse(JSON.stringify(lfStrategy));
       strategy.nodes[0].output_variable = 'raw_lf';
       strategy.nodes.splice(1, 0, {
         id: 'parser',
         type: 'Parse_JSON',
         input_variable: 'raw_lf',
         output_variable: 'lf_json_object',
       });
       strategy.edges = [
        { from: 'start', to: 'parser' },
        { from: 'parser', to: 'lf_converter' },
       ];
       const executorWithParsing = new StrategyExecutor(strategy);
       
       mockLlmProvider.generate.mockResolvedValueOnce({ text: JSON.stringify(lfRule) });

       const result = await executorWithParsing.execute(mockLlmProvider, mockReasonerService, {});

       expect(result).toEqual(['mortal(X) :- is_a(X,human).']);
    });

    test('should handle various argument types correctly', async () => {
        const lfFact = {
            type: 'fact',
            fact: {
                predicate: 'test_pred',
                args: [
                    { type: 'atom', value: 'my_atom' },
                    { type: 'string', value: 'A string with spaces' },
                    { type: 'number', value: 123.45 },
                    { type: 'variable', name: 'MyVar' },
                    { type: 'list', value: [{ type: 'atom', value: 'a' }, { type: 'number', value: 1 }] },
                ],
            },
        };
        const strategy = JSON.parse(JSON.stringify(lfStrategy));
        strategy.nodes[0].output_variable = 'raw_lf';
        strategy.nodes.splice(1, 0, {
          id: 'parser',
          type: 'Parse_JSON',
          input_variable: 'raw_lf',
          output_variable: 'lf_json_object',
        });
        strategy.edges = [
         { from: 'start', to: 'parser' },
         { from: 'parser', to: 'lf_converter' },
        ];
        const executorWithParsing = new StrategyExecutor(strategy);
        
        mockLlmProvider.generate.mockResolvedValueOnce({ text: JSON.stringify(lfFact) });

        const result = await executorWithParsing.execute(mockLlmProvider, mockReasonerService, {});

        expect(result).toEqual(["test_pred(my_atom,'A string with spaces',123.45,MyVar,[a,1])."]);
    });
  });

  describe('Conditional_Router Node', () => {
    const conditionalStrategy = {
      id: 'conditional-test-strategy',
      name: 'Conditional Test Strategy',
      nodes: [
        { id: 'start', type: 'LLM_Call', prompt_text: { user: 'Initial' }, output_variable: 'raw_sir' },
        { id: 'parser', type: 'Parse_JSON', input_variable: 'raw_sir', output_variable: 'sir_json_object' },
        {
          id: 'router',
          type: 'Conditional_Router',
          input_variable: 'sir_json_object',
          branches: [
            { condition: 'property_exists', property: 'error', target: 'error_handler' },
            { condition: 'default', target: 'success_handler' },
          ],
        },
        { id: 'error_handler', type: 'LLM_Call', prompt_text: { user: 'Error handling' }, output_variable: 'final_result' },
        { id: 'success_handler', type: 'LLM_Call', prompt_text: { user: 'Success handling' }, output_variable: 'final_result' },
      ],
      edges: [
        { from: 'start', to: 'parser' },
        { from: 'parser', to: 'router' },
      ],
      result_variable: 'final_result'
    };

    test('should route to the "error" branch if the condition is met', async () => {
      const executor = new StrategyExecutor(conditionalStrategy);
      const initialContext = { naturalLanguageText: 'test' };
      
      mockLlmProvider.generate.mockResolvedValueOnce({ text: '```json\n{"error": "Invalid JSON"}\n```' });
      mockLlmProvider.generate.mockResolvedValueOnce({ text: 'Error Handled Output' });

      const result = await executor.execute(mockLlmProvider, mockReasonerService, initialContext);

      expect(result).toBe('Error Handled Output');
      expect(mockLlmProvider.generate).toHaveBeenCalledTimes(2);
      expect(logger.debug).toHaveBeenCalledWith(expect.stringContaining("Condition 'property_exists' met. Routing to error_handler."));
    });

    test('should route to the "default" branch if no other condition is met', async () => {
      const executor = new StrategyExecutor(conditionalStrategy);
      const initialContext = { naturalLanguageText: 'test' };

      mockLlmProvider.generate.mockResolvedValueOnce({ text: '```json\n{"data": "some value"}\n```' });
      mockLlmProvider.generate.mockResolvedValueOnce({ text: 'Success Handled Output' });

      const result = await executor.execute(mockLlmProvider, mockReasonerService, initialContext);

      expect(result).toBe('Success Handled Output');
      expect(mockLlmProvider.generate).toHaveBeenCalledTimes(2);
      expect(logger.debug).toHaveBeenCalledWith(expect.stringContaining("No condition met. Routing to default target success_handler."));
    });
  });
});