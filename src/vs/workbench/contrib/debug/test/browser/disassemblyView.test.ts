/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { $, Dimension } from '../../../../../base/browser/dom.js';
import { mainWindow } from '../../../../../base/browser/window.js';
import { DeferredPromise } from '../../../../../base/common/async.js';
import { Event } from '../../../../../base/common/event.js';
import { DisposableStore, toDisposable } from '../../../../../base/common/lifecycle.js';
import { ThemeIcon } from '../../../../../base/common/themables.js';
import { upcastPartial } from '../../../../../base/test/common/mock.js';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../../../base/test/common/utils.js';
import { TestConfigurationService } from '../../../../../platform/configuration/test/common/testConfigurationService.js';
import { IListService, ListService } from '../../../../../platform/list/browser/listService.js';
import { TestEditorGroupView, workbenchInstantiationService } from '../../../../test/browser/workbenchTestServices.js';
import { breakpoint, debugStackframe } from '../../browser/debugIcons.js';
import { DisassemblyView } from '../../browser/disassemblyView.js';
import { COPY_ALL_INSTRUCTIONS_ID } from '../../browser/debugCommands.js';
import { IDebugService, IDebugSession, IStackFrame, IThread, IViewModel, State } from '../../common/debug.js';
import { ICommandService } from '../../../../../platform/commands/common/commands.js';
import { IClipboardService } from '../../../../../platform/clipboard/common/clipboardService.js';
import { CommandService } from '../../../../services/commands/common/commandService.js';
import { createMockDebugModel } from './mockDebugModel.js';

suite('Debug - Disassembly View', () => {
	const disposables = ensureNoDisposablesAreLeakedInTestSuite();

	test('renders and updates a breakpoint when reopened at a different instruction reference', async () => {
		const store = disposables.add(new DisposableStore());
		const model = createMockDebugModel(store);
		const previousReference = '0x1000';
		const currentReference = '0x1004';
		const address = BigInt(currentReference);
		const breakpointOptions = { instructionReference: previousReference, offset: 4, address, canPersist: false };
		model.addInstructionBreakpoint(breakpointOptions);

		const thread = upcastPartial<IThread>({ getTopStackFrame: (): IStackFrame => stackFrame });
		const stackFrame = upcastPartial<IStackFrame>({ thread, instructionPointerReference: currentReference });
		const session = upcastPartial<IDebugSession>({
			disassemble: async (reference, _offset, instructionOffset, instructionCount) => {
				if (reference !== currentReference) {
					return undefined;
				}
				return Array.from({ length: instructionCount }, (_, index) => {
					const offset = instructionOffset + index;
					return { address: offset === -1 ? previousReference : offset === 0 ? currentReference : '-1', instruction: 'nop' };
				});
			},
		});
		const viewModel = upcastPartial<IViewModel>({
			focusedSession: session,
			focusedStackFrame: stackFrame,
			onDidFocusStackFrame: Event.None,
		});
		const instantiationService = workbenchInstantiationService({
			configurationService: () => new TestConfigurationService({ debug: { disassemblyView: { showSourceCode: false } }, editor: {} }),
		}, store);
		instantiationService.stub(IListService, store.add(new ListService()));
		instantiationService.stub(IDebugService, upcastPartial<IDebugService>({
			state: State.Stopped,
			onDidChangeState: Event.None,
			getModel: () => model,
			getViewModel: () => viewModel,
		}));

		const container = mainWindow.document.body.appendChild($('div'));
		container.style.width = '500px';
		store.add(toDisposable(() => container.remove()));
		const view = store.add(instantiationService.createInstance(DisassemblyView, new TestEditorGroupView(0)));
		const focused = new DeferredPromise<void>();
		const observer = new mainWindow.MutationObserver(() => {
			observer.disconnect();
			focused.complete();
		});
		store.add(toDisposable(() => observer.disconnect()));
		observer.observe(container, { subtree: true, attributeFilter: ['aria-activedescendant'] });
		view.create(container);
		view.layout(new Dimension(500, 200));
		await focused.p;

		const icon = container.querySelector(ThemeIcon.asCSSSelector(debugStackframe));
		assert.ok(icon, 'The current instruction arrow should be rendered');
		assert.ok(icon.matches(ThemeIcon.asCSSSelector(breakpoint.regular)), 'The arrow should also show the existing breakpoint');

		model.setEnablement(model.getInstructionBreakpoints()[0], false);
		assert.ok(icon.matches(ThemeIcon.asCSSSelector(breakpoint.disabled)), 'Disabling the breakpoint should update the marker');

		model.removeInstructionBreakpoints(currentReference, 0, address);
		assert.ok(!icon.matches(ThemeIcon.asCSSSelector(breakpoint.disabled)), 'Removing the breakpoint should clear the marker');

		model.addInstructionBreakpoint(breakpointOptions);
		assert.ok(icon.matches(ThemeIcon.asCSSSelector(breakpoint.regular)), 'Adding a breakpoint should restore the marker');
	});

	/** Creates a disassembly view for the given session; resolves once the first instructions render. */
	function createView(store: DisposableStore, session: IDebugSession, model: ReturnType<typeof createMockDebugModel>, stackFrame: IStackFrame, written: string[]): Promise<{ view: DisassemblyView; instantiationService: ReturnType<typeof workbenchInstantiationService> }> {
		const viewModel = upcastPartial<IViewModel>({
			focusedSession: session,
			focusedStackFrame: stackFrame,
			onDidFocusStackFrame: Event.None,
		});
		const instantiationService = workbenchInstantiationService({
			configurationService: () => new TestConfigurationService({ debug: { disassemblyView: { showSourceCode: false } }, editor: {} }),
		}, store);
		instantiationService.stub(IListService, store.add(new ListService()));
		instantiationService.stub(IClipboardService, upcastPartial<IClipboardService>({ writeText: async value => { written.push(value); } }));
		instantiationService.stub(ICommandService, store.add(instantiationService.createInstance(CommandService)));
		instantiationService.stub(IDebugService, upcastPartial<IDebugService>({
			state: State.Stopped,
			onDidChangeState: Event.None,
			getModel: () => model,
			getViewModel: () => viewModel,
		}));

		const container = mainWindow.document.body.appendChild($('div'));
		container.style.width = '500px';
		store.add(toDisposable(() => container.remove()));
		const view = store.add(instantiationService.createInstance(DisassemblyView, new TestEditorGroupView(0)));
		const focused = new DeferredPromise<void>();
		const observer = new mainWindow.MutationObserver(() => {
			observer.disconnect();
			focused.complete();
		});
		store.add(toDisposable(() => observer.disconnect()));
		observer.observe(container, { subtree: true, attributeFilter: ['aria-activedescendant'] });
		view.create(container);
		view.layout(new Dimension(500, 200));
		return focused.p.then(() => ({ view, instantiationService }));
	}

	/** Resolves once the mock adapter has been called at least `expected` times. */
	function waitForCalls(calls: boolean[], expected: number): Promise<void> {
		return new Promise(resolve => {
			const start = Date.now();
			const timer = mainWindow.setInterval(() => {
				if (calls.length >= expected || Date.now() - start > 5000) {
					mainWindow.clearInterval(timer);
					resolve();
			}
			}, 10);
		});
	}

	test('disassemble requests resolveSymbols per text mode and compound mode appends raw text', async () => {
		const store = disposables.add(new DisposableStore());
		const model = createMockDebugModel(store);
		const reference = '0x1000';
		const thread = upcastPartial<IThread>({ getTopStackFrame: (): IStackFrame => stackFrame });
		const stackFrame = upcastPartial<IStackFrame>({ thread, instructionPointerReference: reference });
		const calls: boolean[] = [];
		const session = upcastPartial<IDebugSession>({
			disassemble: async (_reference, _offset, instructionOffset, instructionCount, resolveSymbols = true) => {
				calls.push(resolveSymbols);
				return Array.from({ length: instructionCount }, (_, index) => ({
					address: String(0x1000 + instructionOffset + index),
					instruction: resolveSymbols ? 'mov eax, [a]' : 'mov eax, [ebp+0xC]',
				}));
			},
		});
		const { view } = await createView(store, session, model, stackFrame, []);

		// Each reloadDisassembly issues a main load plus a baseline load (the
		// reference->address map is cleared on every reload), so every mode
		// switch produces two disassemble requests with the mode's flag.
		// Default mode is 'symbol': both initial loads resolve symbols.
		assert.strictEqual(view.getDisasmMode(), 'symbol');
		await waitForCalls(calls, 2);
		assert.deepStrictEqual(calls, [true, true]);
		assert.ok(view.getVisibleInstructionText().split('\n').every(line => line === 'mov eax, [a]'));

		// 'raw' mode refetches with resolveSymbols: false.
		view.setDisasmMode('raw');
		await waitForCalls(calls, 4);
		assert.deepStrictEqual(calls, [true, true, false, false]);
		assert.ok(view.getVisibleInstructionText().split('\n').every(line => line === 'mov eax, [ebp+0xC]'));

		// 'compound' mode: main load (true) + raw load (false), each plus baseline.
		view.setDisasmMode('compound');
		await waitForCalls(calls, 8);
		assert.deepStrictEqual(calls, [true, true, false, false, true, false, true, false]);
		assert.ok(view.getVisibleInstructionText().split('\n').every(line => line === 'mov eax, [a]   ; raw: mov eax, [ebp+0xC]'));
	});

	test('copy commands target the active view and stop working after dispose', async () => {
		const store = disposables.add(new DisposableStore());
		const model = createMockDebugModel(store);
		const reference = '0x1000';
		const thread = upcastPartial<IThread>({ getTopStackFrame: (): IStackFrame => stackFrame });
		const stackFrame = upcastPartial<IStackFrame>({ thread, instructionPointerReference: reference });
		const session = upcastPartial<IDebugSession>({
			disassemble: async (_reference, _offset, instructionOffset, instructionCount) => Array.from({ length: instructionCount }, (_, index) => ({
				address: String(0x1000 + instructionOffset + index),
				instruction: 'nop',
			})),
		});
		const written: string[] = [];
		const { view, instantiationService } = await createView(store, session, model, stackFrame, written);

		const executeCommand = (id: string) => instantiationService.invokeFunction(accessor => accessor.get(ICommandService).executeCommand(id));

		await executeCommand(COPY_ALL_INSTRUCTIONS_ID);
		assert.strictEqual(written.length, 1);
		assert.ok(written[0].includes('nop'));

		// Disposing the view must clear the active view reference.
		view.dispose();
		await executeCommand(COPY_ALL_INSTRUCTIONS_ID);
		assert.strictEqual(written.length, 1, 'Copying after dispose must not write to the clipboard');
	});
});
