// SPDX-License-Identifier: MIT
// Copyright (c) 2027 lowtolerance
// Draws saved SCENE3 packets with Relay's own renderer, and compares with the pictures replay.cpp made with Direct3D.
// draw packets.bin pictures/ [save/] [tiles]       tiles: also say how far off each of 48 squares is
#include "model.hpp"
#include "scene3_raster.hpp"
#include <cstdio>
#include <fstream>
#include <iostream>
using namespace relay;
using Clock = std::chrono::steady_clock;
int main(int n, char** v) {
    std::ifstream in(v[1],std::ios::binary); const std::string dir = v[2], save = n > 3 && std::string(v[3]) != "-" ? v[3] : ""; const bool tiles = n > 4;
    mesh3::Scene scene; mesh3::Raster raster(1); std::vector<double> ms, err, db; uint32_t size; int at = 0, where = 0; double worst = 0, far = 0; size_t most = 0; double each[48]{};
    for (; in.read(reinterpret_cast<char*>(&size),4); ++at) {
        std::vector<uint8_t> b(size); in.read(reinterpret_cast<char*>(b.data()),size);
        const auto t = Clock::now();
        try { scene.next(b); } catch (const std::exception& e) { std::cout << "REFUSED at " << at << ": " << e.what() << "\n"; return 1; }
        if (!raster.draw(scene,t+std::chrono::seconds(5))) { std::cout << "late\n"; return 1; }
        ms.push_back(std::chrono::duration<double,std::milli>(Clock::now()-t).count()); most = std::max(most,raster.count());
        char name[32]; snprintf(name,32,"/a%05d.ppm",at); std::ifstream p(dir+name,std::ios::binary); const bool have = bool(p); if (!have && (save.empty() || at%60)) continue;
        std::vector<uint8_t> want(640*480*3), got(want.size()); if (have) { std::string line; std::getline(p,line); p.read(reinterpret_cast<char*>(want.data()),std::streamsize(want.size())); }
        Image im; raster.show(im); double e = 0, sq = 0; int big = 0;
        for (int i = 0; i < 640*480; ++i) { int m = 0; for (int c = 0; c < 3; ++c) { got[i*3+c] = uint8_t(im.pixels[i]>>(16-8*c)); const int d = std::abs(got[i*3+c]-want[i*3+c]); e += d; sq += double(d)*d; m = std::max(m,d); each[i/640/80*8+i%640/80] += d; } big += m > 32; }
        if (have) { e /= 640*480*3*2.55; err.push_back(e); db.push_back(10*std::log10(255.0*255/(sq/(640*480*3)+1e-9))); far += big; if (e > worst) { worst = e; where = at; } }
        if (!save.empty()) { snprintf(name,32,"/b%05d.ppm",at); std::ofstream o(save+name,std::ios::binary); o << "P6 640 480 255\n"; o.write(reinterpret_cast<char*>(got.data()),std::streamsize(got.size())); }
    }
    double sum = 0, all = 0; for (auto e : err) sum += e; for (auto m : ms) all += m; std::sort(ms.begin(),ms.end()); std::sort(db.begin(),db.end());
    printf("%d pictures accepted, %zu compared. Drawing %.1f ms on average, 99%% under %.1f. Most faces %zu, textures %zu, models %zu\n",at,err.size(),all/ms.size(),ms[ms.size()*99/100],most,scene.textures.size(),scene.meshes.size());
    if (!err.empty()) printf("Average color error %.2f%%, worst %.2f%% at %d. Pixels off by more than 32: %.2f%%. Median %.1f dB, least %.1f dB\n",sum/err.size(),worst,where,far/err.size()/3072,db[db.size()/2],db[0]);
    if (tiles && !err.empty()) for (int i = 0; i < 48; ++i) printf("%2d %5.1f%%%s",i,each[i]/err.size()/(80*80*3*2.55),i%8 == 7 ? "\n" : "   ");
}
