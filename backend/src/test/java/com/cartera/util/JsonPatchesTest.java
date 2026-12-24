package com.cartera.util;

import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

import static org.assertj.core.api.Assertions.assertThat;

class JsonPatchesTest {

    private static final JsonMapper JSON = JsonMapper.builder().build();

    /** La web manda de cada bloque solo las claves que cambian: las demás se quedan, y las listas van enteras. */
    @Test
    void mergesInsideEachBlock() {
        ObjectNode defaults = tree("{'colors':{'up':'a','down':'b'},'bands':{'near':1,'far':2},'hidden':[]}");
        ObjectNode saved = tree("{'colors':{'up':'x','down':'y'},'bands':{'near':3,'far':4},'hidden':['per','bpa']}");
        JsonPatches.mergeDeep(saved, tree("{'colors':{'up':'z','otra':'q'},'bands':{'far':null},'hidden':['per']}"), defaults);
        assertThat(saved).isEqualTo(tree("{'colors':{'up':'z','down':'y'},'bands':{'near':3,'far':2},'hidden':['per']}"));
    }

    private static ObjectNode tree(String json) {
        return (ObjectNode) JSON.readTree(json.replace('\'', '"'));
    }
}
