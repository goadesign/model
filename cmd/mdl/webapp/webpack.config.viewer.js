/* eslint-disable @typescript-eslint/no-var-requires */
/* eslint-env node */

// This configuration builds the embeddable model viewer (src/viewer) as one
// ES module, dist-viewer/model-viewer.js, for pages outside the mdl tool. The
// page provides React. A second module, model-viewer-font.js, carries the font
// a page can turn on for its diagrams, so that other pages do not load it.
// Beside the modules it writes their type declarations and the license of the
// layout engine. "mdl viewer-bundle" copies these files out of the mdl binary.

const fs = require('fs');
const path = require('path');
const webpack = require('webpack');

const base = require('./webpack.config.base');

// declarations is the text of model-viewer.d.ts: the public types, which
// are plain declarations already, followed by the component itself.
const declarations = () =>
	fs.readFileSync(path.resolve(__dirname, 'src/viewer/types.ts'), 'utf8') + `
import type {ForwardRefExoticComponent, RefAttributes} from "react";

/**
 * ModelViewer shows one view of a model. See ModelViewerProps for its inputs
 * and events and ModelViewerHandle for what its ref offers.
 */
export declare const ModelViewer: ForwardRefExoticComponent<ModelViewerProps & RefAttributes<ModelViewerHandle>>;
`;

// fontDeclarations is the text of model-viewer-font.d.ts.
const fontDeclarations = `/**
 * enableBundledFont makes every diagram of the page use the Inter font that
 * "mdl" uses, and makes the SVG files they export carry it. Call it once,
 * before the page shows its first diagram.
 */
export declare function enableBundledFont(): void;
`;

// fontNotice names the license of the font, whose text is inside the module.
const fontNotice = `/*!
 * Inter font for the diagrams of the model viewer, from goa.design/model.
 * Copyright 2016 The Inter Project Authors, SIL Open Font License 1.1.
 */`;

// notice names the licenses of what the module contains and where the
// source of the layout engine is, as its license requires.
const notice = `/*!
 * Model viewer, from goa.design/model (MIT License).
 * Includes elkjs, the Eclipse Layout Kernel for JavaScript, under the
 * Eclipse Public License 2.0 (see LICENSE.elk.txt). Source:
 * https://github.com/kieler/elkjs
 */`;

// ViewerFiles writes the files that accompany the module.
class ViewerFiles {
	apply(compiler) {
		compiler.hooks.thisCompilation.tap('ViewerFiles', compilation => {
			compilation.hooks.processAssets.tap(
				{name: 'ViewerFiles', stage: webpack.Compilation.PROCESS_ASSETS_STAGE_ADDITIONAL},
				() => {
					const {RawSource} = webpack.sources;
					compilation.emitAsset('model-viewer.d.ts', new RawSource(declarations()));
					compilation.emitAsset('model-viewer-font.d.ts', new RawSource(fontDeclarations));
					compilation.emitAsset('LICENSE.elk.txt', new RawSource(
						fs.readFileSync(path.resolve(__dirname, 'node_modules/elkjs/LICENSE.md')),
					));
				},
			);
		});
	}
}

module.exports = {
	mode: 'production',
	entry: {
		'model-viewer': './src/viewer/index.ts',
		'model-viewer-font': './src/viewer/bundled-font.ts',
	},
	devtool: false,
	resolve: base.resolve,
	module: base.module,
	experiments: {outputModule: true},
	externalsType: 'module',
	externals: [
		{
			react: 'react',
			'react/jsx-runtime': 'react/jsx-runtime',
		},
		// The font module turns the font on in the viewer module beside it.
		({request, contextInfo}, done) => {
			const fromFont = contextInfo.issuer === path.resolve(__dirname, 'src/viewer/bundled-font.ts');
			done(null, fromFont && request === './diagram-font' ? './model-viewer.js' : undefined);
		},
	],
	output: {
		path: path.resolve(__dirname, 'dist-viewer/'),
		filename: '[name].js',
		library: {type: 'module'},
		clean: true,
	},
	optimization: {
		// The page loads the viewer as one file: the layout engine is not split out.
		splitChunks: false,
		runtimeChunk: false,
	},
	plugins: [
		new webpack.optimize.LimitChunkCountPlugin({maxChunks: 2}),
		new ViewerFiles(),
		// The notice is added after the module is minified so that it stays
		// in the file, and starts with "/*!" so that a page that bundles the
		// module again keeps it.
		new webpack.BannerPlugin({
			banner: notice,
			raw: true,
			stage: webpack.Compilation.PROCESS_ASSETS_STAGE_REPORT,
			include: /model-viewer\.js$/,
		}),
		new webpack.BannerPlugin({
			banner: fontNotice,
			raw: true,
			stage: webpack.Compilation.PROCESS_ASSETS_STAGE_REPORT,
			include: /model-viewer-font\.js$/,
		}),
	],
	performance: {hints: false},
};
