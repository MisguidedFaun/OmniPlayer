#!/usr/bin/env python3
"""Stores the large weights of an ONNX model as 8-bit numbers, so that the file is about four times smaller.

    python3 shrink.py <official.onnx> <smaller.onnx>

Each such weight becomes 8-bit numbers, a scale for each channel, and a DequantizeLinear node that turns them back
into 32-bit numbers when the model is loaded. Nothing else in the model changes. Needs the packages onnx and numpy.
"""
import sys

import numpy as np
import onnx
from onnx import helper, numpy_helper

SMALLEST = 2000

model = onnx.load(sys.argv[1])
graph = model.graph
uses = {}
for node in graph.node:
    for position, name in enumerate(node.input):
        uses.setdefault(name, node.op_type)
weights, nodes = [], []
for tensor in graph.initializer:
    a = numpy_helper.to_array(tensor)
    if a.dtype != np.float32 or a.size < SMALLEST:
        weights.append(tensor)
        continue
    if a.ndim == 1:
        scale = shape = np.array(abs(a).max() / 127, 'f4')
        axis = {}
    else:
        channel = 1 if uses.get(tensor.name) in ('LSTM', 'MatMul', 'Gemm') else 0
        scale = (abs(a).max(axis=tuple(i for i in range(a.ndim) if i != channel)) / 127).astype('f4')
        scale[scale == 0] = 1
        shape = scale.reshape([-1 if i == channel else 1 for i in range(a.ndim)])
        axis = {'axis': channel}
    small = np.clip(np.round(a / shape), -127, 127).astype('i1')
    weights += [numpy_helper.from_array(small, tensor.name + '_q'), numpy_helper.from_array(scale, tensor.name + '_s')]
    nodes.append(helper.make_node('DequantizeLinear', [tensor.name + '_q', tensor.name + '_s'], [tensor.name], **axis))
changed = {node.output[0] for node in nodes}
nodes += graph.node
inputs = [i for i in graph.input if i.name not in changed]
for field, values in ((graph.initializer, weights), (graph.node, nodes), (graph.input, inputs)):
    del field[:]
    field.extend(values)
with open(sys.argv[2], 'wb') as file:
    file.write(model.SerializeToString(deterministic=True))
