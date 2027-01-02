// SPDX-License-Identifier: MIT
// Copyright (c) 2027 lowtolerance
// compile shaders.txt shaders.h, under Wine: assembles or compiles each shader and leaves out the comments the compiler adds.
#include <windows.h>
#include <stdio.h>
#include <string>
#include <fstream>
#include <sstream>
#include <d3dcommon.h>
typedef HRESULT (WINAPI *C)(const void*,SIZE_T,const char*,const void*,void*,const char*,const char*,UINT,UINT,ID3DBlob**,ID3DBlob**); typedef HRESULT (WINAPI *A)(const char*,UINT,const void*,void*,DWORD,ID3DBlob**,ID3DBlob**);
int main(int n,char**v){ HMODULE m=LoadLibraryA("d3dcompiler_47.dll"),x=LoadLibraryA("d3dx9_43.dll"); C c=(C)GetProcAddress(m,"D3DCompile"); A a=(A)GetProcAddress(x,"D3DXAssembleShader"); int bad=0;
 std::ifstream in(v[1]); std::ofstream o(v[2]); o<<"// Made by build.sh from shaders.txt. Do not edit.\n"; std::string line,name,prof,src; auto done=[&]{ if(name.empty())return; ID3DBlob*b=0,*e=0; HRESULT r=prof=="asm"?a(src.c_str(),(UINT)src.size(),0,0,0,&b,&e):c(src.c_str(),src.size(),name.c_str(),0,0,"main",prof.c_str(),0,0,&b,&e); if(FAILED(r)||!b){ printf("%s %s: %lx %s\n",name.c_str(),prof.c_str(),(long)r,e?(char*)e->GetBufferPointer():""); bad++; return; } const DWORD*p=(const DWORD*)b->GetBufferPointer(); int k=b->GetBufferSize()/4; o<<"static const DWORD "<<name<<"[] = {"; for(int i=0;i<k;i++){ if((p[i]&0xffff)==0xfffe){ i+=p[i]>>16; continue;} char s[16]; sprintf(s,"0x%08lx,",p[i]); o<<s; } o<<"};\n"; };
 while(std::getline(in,line)){ if(!line.empty()&&line.back()=='\r')line.pop_back(); if(line.rfind("== ",0)==0){ done(); std::istringstream s(line.substr(3)); s>>name>>prof; src.clear(); } else if (line.rfind("//",0)) src+=line+"\n"; } done(); printf("%d failed\n",bad); return bad; }
